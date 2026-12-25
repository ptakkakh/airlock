//! Airlock — a send to a stranger waits in a PDA escrow. An agent may only
//! shorten the wait down to the owner's floor, extend it up to the owner's max,
//! or return the money to the owner. It can never send it anywhere else.
//!
//! A send starts in one of two ways: the owner signs `create_pending`, or money arrives on a
//! *lane* — an address derived from (vault, recipient, kind). Whoever pays a lane has already
//! chosen the recipient, because the recipient is part of the address; so anyone may turn what
//! lies on it into a normal send, and nobody can point it at somebody else.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{
    self, CloseAccount, Mint, SyncNative, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx");

/// Wrapped SOL. A send of SOL waits as wSOL and is unwrapped straight into the recipient's wallet.
pub const NATIVE_MINT: Pubkey = pubkey!("So11111111111111111111111111111111111111112");

/// Any token of the classic SPL Token program is accepted, plus SOL (as wSOL). Token-2022 is not:
/// its extensions (permanent delegate, transfer hooks, transfer fees, required memos) could take
/// the money out of the escrow or block its return, which would break the promise above.
pub const CLASSIC_TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

/// Upper bound for the owner's max window: 7 days.
pub const MAX_WINDOW: i64 = 7 * 24 * 3600;

/// Sends from lanes are numbered from here, sends signed by the owner from 0. Two counters, so that
/// strangers paying a lane cannot disturb a send the owner is signing. (2^48 is exact in JavaScript.)
pub const LANE_NONCE_BASE: u64 = 1 << 48;

#[program]
pub mod airlock {
    use super::*;

    /// Create the owner's vault. Settings are immutable afterwards (a change = a new vault);
    /// the only later change is `revoke_agent`, which tightens.
    pub fn init_vault(
        ctx: Context<InitVault>,
        floor_secs: i64,
        max_secs: i64,
        agent: Pubkey,
        guard: Pubkey,
    ) -> Result<()> {
        require!(floor_secs >= 0 && floor_secs <= max_secs && max_secs <= MAX_WINDOW, E::BadSettings);
        let v = &mut ctx.accounts.vault;
        v.owner = ctx.accounts.owner.key();
        v.agent = agent;
        v.guard = guard;
        v.floor_secs = floor_secs;
        v.max_secs = max_secs;
        v.next_nonce = 0;
        v.bump = ctx.bumps.vault;
        v.lane_nonce = LANE_NONCE_BASE;
        emit!(VaultCreated { vault: v.key(), owner: v.owner, agent, guard, floor_secs, max_secs });
        Ok(())
    }

    /// Owner sends `amount` from the vault into a fresh escrow for `recipient_owner`.
    /// kind: 0 = a person (auto-refund possible), 1 = a business/service (never auto-refunded).
    pub fn create_pending(ctx: Context<CreatePending>, amount: u64, kind: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(amount > 0, E::ZeroAmount);
        require!(kind <= 1, E::BadKind);
        require!(ctx.accounts.vault_ata.amount >= amount, E::InsufficientFunds);
        // SOL is delivered as lamports: a brand-new recipient must end up rent-exempt, or release could never succeed
        if ctx.accounts.mint.key() == NATIVE_MINT {
            require!(amount >= Rent::get()?.minimum_balance(0), E::AmountTooSmall);
        }

        let v = &mut ctx.accounts.vault;
        let p = &mut ctx.accounts.pending;
        p.vault = v.key();
        p.owner = v.owner;
        p.mint = ctx.accounts.mint.key();
        p.recipient_owner = ctx.accounts.recipient_owner.key();
        p.amount = amount;
        p.nonce = v.next_nonce;
        p.created_ts = now;
        p.floor_ts = now + v.floor_secs;
        p.max_ts = now + v.max_secs;
        p.release_ts = p.max_ts;
        // a withdrawal to yourself always waits the full max ("withdraw to yourself first" is a scam script)
        p.is_self = p.recipient_owner == v.owner;
        p.kind = kind;
        p.evidence_hash = [0u8; 32];
        p.decisions = 0;
        p.bump = ctx.bumps.pending;
        p.from_lane = false;
        p.rent_to = v.owner;
        v.next_nonce = v.next_nonce.checked_add(1).ok_or(E::Overflow)?;

        let owner = v.owner;
        let seeds: &[&[&[u8]]] = &[&[b"vault", owner.as_ref(), &[v.bump]]];
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault_ata.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: v.to_account_info(),
                },
            )
            .with_signer(seeds),
            amount,
            ctx.accounts.mint.decimals,
        )?;

        emit!(PendingCreated {
            pending: p.key(),
            vault: v.key(),
            owner,
            recipient_owner: p.recipient_owner,
            mint: p.mint,
            amount,
            nonce: p.nonce,
            kind,
            floor_ts: p.floor_ts,
            max_ts: p.max_ts,
            is_self: p.is_self,
        });
        Ok(())
    }

    /// Anyone (crank): turn everything of one token that lies on a lane into a normal send to the
    /// lane's recipient. The caller lends the rent and gets it back when the send ends.
    /// SOL is taken from the lane itself; `lane_ata` holds tokens (and wSOL, if somebody sent that).
    pub fn open_lane(ctx: Context<OpenLane>, kind: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(kind <= 1, E::BadKind);
        let native = ctx.accounts.mint.key() == NATIVE_MINT;
        let (vault_key, recipient) = (ctx.accounts.vault.key(), ctx.accounts.recipient_owner.key());
        let (kind_seed, bump_seed) = ([kind], [ctx.bumps.lane]);
        let seeds: &[&[&[u8]]] = &[&[b"lane", vault_key.as_ref(), recipient.as_ref(), &kind_seed, &bump_seed]];

        let mut amount = 0u64;
        if native {
            let lamports = ctx.accounts.lane.lamports();
            if lamports > 0 {
                anchor_lang::system_program::transfer(
                    CpiContext::new(
                        ctx.accounts.system_program.key(),
                        anchor_lang::system_program::Transfer {
                            from: ctx.accounts.lane.to_account_info(),
                            to: ctx.accounts.escrow.to_account_info(),
                        },
                    )
                    .with_signer(seeds),
                    lamports,
                )?;
                token_interface::sync_native(CpiContext::new(
                    ctx.accounts.token_program.key(),
                    SyncNative { account: ctx.accounts.escrow.to_account_info() },
                ))?;
                amount = lamports;
            }
        }
        if let Some(from) = &ctx.accounts.lane_ata {
            let expected = anchor_spl::associated_token::get_associated_token_address_with_program_id(
                &ctx.accounts.lane.key(),
                &ctx.accounts.mint.key(),
                &ctx.accounts.token_program.key(),
            );
            require_keys_eq!(from.key(), expected, E::BadLaneAccount);
            if from.amount > 0 {
                token_interface::transfer_checked(
                    CpiContext::new(
                        ctx.accounts.token_program.key(),
                        TransferChecked {
                            from: from.to_account_info(),
                            mint: ctx.accounts.mint.to_account_info(),
                            to: ctx.accounts.escrow.to_account_info(),
                            authority: ctx.accounts.lane.to_account_info(),
                        },
                    )
                    .with_signer(seeds),
                    from.amount,
                    ctx.accounts.mint.decimals,
                )?;
                amount = amount.checked_add(from.amount).ok_or(E::Overflow)?;
            }
        }
        require!(amount > 0, E::ZeroAmount);
        if native {
            require!(amount >= Rent::get()?.minimum_balance(0), E::AmountTooSmall);
        }

        let v = &mut ctx.accounts.vault;
        let p = &mut ctx.accounts.pending;
        p.vault = vault_key;
        p.owner = v.owner;
        p.mint = ctx.accounts.mint.key();
        p.recipient_owner = recipient;
        p.amount = amount;
        p.nonce = v.lane_nonce;
        p.created_ts = now;
        p.floor_ts = now + v.floor_secs;
        p.max_ts = now + v.max_secs;
        p.release_ts = p.max_ts;
        p.is_self = false; // the owner is refused as a lane's recipient
        p.kind = kind;
        p.evidence_hash = [0u8; 32];
        p.decisions = 0;
        p.bump = ctx.bumps.pending;
        p.from_lane = true;
        p.rent_to = ctx.accounts.payer.key();
        v.lane_nonce = v.lane_nonce.checked_add(1).ok_or(E::Overflow)?;

        emit!(PendingCreated {
            pending: p.key(),
            vault: vault_key,
            owner: p.owner,
            recipient_owner: recipient,
            mint: p.mint,
            amount,
            nonce: p.nonce,
            kind,
            floor_ts: p.floor_ts,
            max_ts: p.max_ts,
            is_self: false,
        });
        Ok(())
    }

    /// Owner: take back tokens that lie on a lane and cannot become a send (Token-2022, for example).
    /// Only ever into the owner's own associated token account.
    pub fn rescue_lane(ctx: Context<RescueLane>, kind: u8) -> Result<()> {
        let (vault_key, recipient) = (ctx.accounts.vault.key(), ctx.accounts.recipient_owner.key());
        let (kind_seed, bump_seed) = ([kind], [ctx.bumps.lane]);
        let seeds: &[&[&[u8]]] = &[&[b"lane", vault_key.as_ref(), recipient.as_ref(), &kind_seed, &bump_seed]];
        let amount = ctx.accounts.lane_ata.amount;
        require!(amount > 0, E::ZeroAmount);
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.lane_ata.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.owner_ata.to_account_info(),
                    authority: ctx.accounts.lane.to_account_info(),
                },
            )
            .with_signer(seeds),
            amount,
            ctx.accounts.mint.decimals,
        )
    }

    /// Agent: land earlier — never below the owner's floor.
    pub fn shorten(ctx: Context<AgentAct>, new_ts: i64, evidence_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.pending;
        require!(now < p.release_ts, E::WindowClosed);
        require!(!p.is_self, E::SelfWithdrawal);
        require!(new_ts >= p.floor_ts && new_ts < p.release_ts, E::BadTs);
        require!(evidence_hash != [0u8; 32], E::NoEvidence);
        let old = p.release_ts;
        p.release_ts = new_ts;
        p.evidence_hash = evidence_hash;
        p.decisions = p.decisions.saturating_add(1);
        emit!(WindowChanged { pending: p.key(), old_ts: old, new_ts, evidence_hash, shortened: true });
        Ok(())
    }

    /// Agent: hold longer — never beyond the owner's max.
    pub fn extend(ctx: Context<AgentAct>, new_ts: i64, evidence_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.pending;
        require!(now < p.release_ts, E::WindowClosed);
        require!(new_ts > p.release_ts && new_ts <= p.max_ts, E::BadTs);
        require!(evidence_hash != [0u8; 32], E::NoEvidence);
        let old = p.release_ts;
        p.release_ts = new_ts;
        p.evidence_hash = evidence_hash;
        p.decisions = p.decisions.saturating_add(1);
        emit!(WindowChanged { pending: p.key(), old_ts: old, new_ts, evidence_hash, shortened: false });
        Ok(())
    }

    /// Return the money — only ever to the owner: a send from the vault goes back into the vault, a send
    /// that came through a lane goes back to the owner's wallet (tokens: its associated token account).
    /// owner: any time before release. guard (Telegram "cancel" key): same, on the owner's behalf.
    /// agent: only for sends to a person, never for withdrawals to self.
    pub fn refund(ctx: Context<Refund>, evidence_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let v = &ctx.accounts.vault;
        let p = &ctx.accounts.pending;
        let signer = ctx.accounts.signer.key();
        let by_owner = signer == v.owner;
        let by_guard = v.guard != Pubkey::default() && signer == v.guard;
        let by_agent = v.agent != Pubkey::default() && signer == v.agent;
        require!(by_owner || by_guard || by_agent, E::Unauthorized);
        require!(now < p.release_ts, E::WindowClosed);
        if by_agent && !by_owner && !by_guard {
            require!(!p.is_self, E::SelfWithdrawal);
            require!(p.kind == 0, E::NotAPerson);
            require!(evidence_hash != [0u8; 32], E::NoEvidence);
        }
        let by = if by_owner { 0u8 } else if by_guard { 1 } else { 2 };
        let (pending_key, amount) = (p.key(), p.amount);
        // the only possible destination: derived, not chosen by the signer
        let to_owner_wallet = p.from_lane && ctx.accounts.mint.key() == NATIVE_MINT;
        let expected = if to_owner_wallet {
            v.owner
        } else {
            anchor_spl::associated_token::get_associated_token_address_with_program_id(
                &if p.from_lane { v.owner } else { v.key() },
                &ctx.accounts.mint.key(),
                &ctx.accounts.token_program.key(),
            )
        };
        require_keys_eq!(ctx.accounts.refund_to.key(), expected, E::BadRefundAccount);
        if to_owner_wallet {
            unwrap_and_pay(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.pending,
                &ctx.accounts.refund_to.to_account_info(),
            )?;
        } else {
            move_and_close(
                &ctx.accounts.token_program,
                &ctx.accounts.mint,
                &ctx.accounts.escrow,
                &ctx.accounts.refund_to.to_account_info(),
                &ctx.accounts.pending,
                &ctx.accounts.rent_to.to_account_info(),
            )?;
        }
        emit!(Refunded { pending: pending_key, by, evidence_hash, amount });
        Ok(())
    }

    /// Anyone (crank): after release_ts, deliver to the recipient. Tokens go to the recipient's
    /// associated token account (the crank creates it first if needed); SOL goes straight to the wallet.
    pub fn release(ctx: Context<Release>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.pending;
        require!(now >= p.release_ts, E::TooEarly);
        let (pending_key, recipient) = (p.key(), p.recipient_owner);
        let amount = ctx.accounts.escrow.amount;
        if ctx.accounts.mint.key() == NATIVE_MINT {
            unwrap_and_pay(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.pending,
                &ctx.accounts.recipient_owner.to_account_info(),
            )?;
        } else {
            let expected = anchor_spl::associated_token::get_associated_token_address_with_program_id(
                &recipient,
                &ctx.accounts.mint.key(),
                &ctx.accounts.token_program.key(),
            );
            require_keys_eq!(ctx.accounts.recipient_ata.key(), expected, E::BadRecipientAccount);
            move_and_close(
                &ctx.accounts.token_program,
                &ctx.accounts.mint,
                &ctx.accounts.escrow,
                &ctx.accounts.recipient_ata.to_account_info(),
                &ctx.accounts.pending,
                &ctx.accounts.rent_to.to_account_info(),
            )?;
        }
        emit!(Released { pending: pending_key, recipient_owner: recipient, amount, cranker: ctx.accounts.cranker.key() });
        Ok(())
    }

    /// Owner: remove the agent immediately (tightening). Pending sends flow to their release_ts.
    pub fn revoke_agent(ctx: Context<OwnerOnly>) -> Result<()> {
        let v = &mut ctx.accounts.vault;
        v.agent = Pubkey::default();
        emit!(AgentRevoked { vault: v.key() });
        Ok(())
    }

    /// Owner: remove the Telegram guard key immediately (tightening).
    pub fn revoke_guard(ctx: Context<OwnerOnly>) -> Result<()> {
        let v = &mut ctx.accounts.vault;
        v.guard = Pubkey::default();
        Ok(())
    }
}

/// SOL: closing a wSOL account hands over all its lamports (amount + rent). Collect them in the pending
/// account and pay the amount out; the rent goes back to whoever lent it when the pending account closes.
fn unwrap_and_pay<'info>(
    token_program: &Interface<'info, TokenInterface>,
    escrow: &InterfaceAccount<'info, TokenAccount>,
    pending: &Account<'info, Pending>,
    to: &AccountInfo<'info>,
) -> Result<()> {
    let amount = escrow.amount;
    let (vault, nonce) = (pending.vault, pending.nonce.to_le_bytes());
    let seeds: &[&[&[u8]]] = &[&[b"pending", vault.as_ref(), nonce.as_ref(), &[pending.bump]]];
    token_interface::close_account(
        CpiContext::new(
            token_program.key(),
            CloseAccount {
                account: escrow.to_account_info(),
                destination: pending.to_account_info(),
                authority: pending.to_account_info(),
            },
        )
        .with_signer(seeds),
    )?;
    let from = pending.to_account_info();
    **from.try_borrow_mut_lamports()? = from.lamports().checked_sub(amount).ok_or(E::Overflow)?;
    **to.try_borrow_mut_lamports()? = to.lamports().checked_add(amount).ok_or(E::Overflow)?;
    Ok(())
}

fn move_and_close<'info>(
    token_program: &Interface<'info, TokenInterface>,
    mint: &InterfaceAccount<'info, Mint>,
    escrow: &InterfaceAccount<'info, TokenAccount>,
    to: &AccountInfo<'info>,
    pending: &Account<'info, Pending>,
    rent_to: &AccountInfo<'info>,
) -> Result<()> {
    let vault = pending.vault;
    let nonce = pending.nonce.to_le_bytes();
    let seeds: &[&[&[u8]]] = &[&[b"pending", vault.as_ref(), nonce.as_ref(), &[pending.bump]]];
    let amount = escrow.amount;
    token_interface::transfer_checked(
        CpiContext::new(
            token_program.key(),
            TransferChecked {
                from: escrow.to_account_info(),
                mint: mint.to_account_info(),
                to: to.clone(),
                authority: pending.to_account_info(),
            },
        )
        .with_signer(seeds),
        amount,
        mint.decimals,
    )?;
    token_interface::close_account(
        CpiContext::new(
            token_program.key(),
            CloseAccount {
                account: escrow.to_account_info(),
                destination: rent_to.clone(),
                authority: pending.to_account_info(),
            },
        )
        .with_signer(seeds),
    )?;
    Ok(())
}

// ---------------------------------------------------------------- accounts

#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub owner: Pubkey,
    pub agent: Pubkey,
    pub guard: Pubkey,
    pub floor_secs: i64,
    pub max_secs: i64,
    pub next_nonce: u64,
    pub bump: u8,
    /// number of the next send that comes through a lane (see LANE_NONCE_BASE)
    pub lane_nonce: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Pending {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub recipient_owner: Pubkey,
    pub mint: Pubkey,
    pub amount: u64,
    pub nonce: u64,
    pub created_ts: i64,
    pub floor_ts: i64,
    pub max_ts: i64,
    pub release_ts: i64,
    pub is_self: bool,
    pub kind: u8,
    pub evidence_hash: [u8; 32],
    pub decisions: u16,
    pub bump: u8,
    /// came through a lane: a return goes to the owner's wallet instead of the vault
    pub from_lane: bool,
    /// who lent the rent of this account and its escrow, and gets it back
    pub rent_to: Pubkey,
}

#[derive(Accounts)]
pub struct InitVault<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + Vault::INIT_SPACE, seeds = [b"vault", owner.key().as_ref()], bump)]
    pub vault: Account<'info, Vault>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreatePending<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"vault", owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
    #[account(constraint = *mint.to_account_info().owner == CLASSIC_TOKEN_PROGRAM @ E::UnsupportedToken)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = vault,
              associated_token::token_program = token_program)]
    pub vault_ata: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: any wallet chosen by the owner; cannot be the vault PDA itself, nor a program
    /// (an executable account cannot receive SOL, so the send could never land)
    #[account(constraint = recipient_owner.key() != vault.key() && !recipient_owner.executable @ E::BadRecipient)]
    pub recipient_owner: UncheckedAccount<'info>,
    #[account(init, payer = owner, space = 8 + Pending::INIT_SPACE,
              seeds = [b"pending", vault.key().as_ref(), &vault.next_nonce.to_le_bytes()], bump)]
    pub pending: Account<'info, Pending>,
    #[account(init, payer = owner, associated_token::mint = mint, associated_token::authority = pending,
              associated_token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    #[account(address = CLASSIC_TOKEN_PROGRAM @ E::UnsupportedToken)]
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(kind: u8)]
pub struct OpenLane<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [b"vault", vault.owner.as_ref()], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    #[account(constraint = *mint.to_account_info().owner == CLASSIC_TOKEN_PROGRAM @ E::UnsupportedToken)]
    pub mint: InterfaceAccount<'info, Mint>,
    /// CHECK: part of the lane's address, so it cannot be swapped; same rules as in create_pending,
    /// and not the owner (paying yourself through a lane would only be a way around the self-send rule)
    #[account(constraint = recipient_owner.key() != vault.key() && recipient_owner.key() != vault.owner
              && !recipient_owner.executable @ E::BadRecipient)]
    pub recipient_owner: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"lane", vault.key().as_ref(), recipient_owner.key().as_ref(), &[kind]], bump)]
    pub lane: SystemAccount<'info>,
    /// the lane's associated token account (checked in the handler); may be left out for SOL
    #[account(mut)]
    pub lane_ata: Option<InterfaceAccount<'info, TokenAccount>>,
    #[account(init, payer = payer, space = 8 + Pending::INIT_SPACE,
              seeds = [b"pending", vault.key().as_ref(), &vault.lane_nonce.to_le_bytes()], bump)]
    pub pending: Account<'info, Pending>,
    #[account(init, payer = payer, associated_token::mint = mint, associated_token::authority = pending,
              associated_token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    #[account(address = CLASSIC_TOKEN_PROGRAM @ E::UnsupportedToken)]
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(kind: u8)]
pub struct RescueLane<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"vault", owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
    pub mint: InterfaceAccount<'info, Mint>,
    /// CHECK: only used to derive the lane
    pub recipient_owner: UncheckedAccount<'info>,
    #[account(seeds = [b"lane", vault.key().as_ref(), recipient_owner.key().as_ref(), &[kind]], bump)]
    pub lane: SystemAccount<'info>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = lane,
              associated_token::token_program = token_program)]
    pub lane_ata: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = owner,
              associated_token::token_program = token_program)]
    pub owner_ata: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct AgentAct<'info> {
    pub agent: Signer<'info>,
    #[account(constraint = vault.agent == agent.key() && vault.agent != Pubkey::default() @ E::Unauthorized)]
    pub vault: Account<'info, Vault>,
    #[account(mut, has_one = vault)]
    pub pending: Account<'info, Pending>,
}

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    pub vault: Account<'info, Vault>,
    #[account(mut, has_one = vault, has_one = mint, close = rent_to)]
    pub pending: Account<'info, Pending>,
    /// CHECK: rent goes back to whoever lent it
    #[account(mut, address = pending.rent_to @ E::Unauthorized)]
    pub rent_to: UncheckedAccount<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = pending,
              associated_token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: the only possible destination is derived and checked in the handler
    #[account(mut)]
    pub refund_to: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct Release<'info> {
    #[account(mut)]
    pub cranker: Signer<'info>,
    pub vault: Account<'info, Vault>,
    #[account(mut, has_one = vault, has_one = mint, has_one = recipient_owner, close = rent_to)]
    pub pending: Account<'info, Pending>,
    /// CHECK: rent goes back to whoever lent it
    #[account(mut, address = pending.rent_to @ E::Unauthorized)]
    pub rent_to: UncheckedAccount<'info>,
    /// CHECK: checked against Pending.recipient_owner via has_one; receives the lamports of a SOL send
    #[account(mut)]
    pub recipient_owner: UncheckedAccount<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = pending,
              associated_token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: tokens: must be the recipient's associated token account (checked in the handler);
    /// SOL: unused, pass the recipient wallet again
    #[account(mut)]
    pub recipient_ata: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct OwnerOnly<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"vault", owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
}

// ---------------------------------------------------------------- events

#[event]
pub struct VaultCreated {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub agent: Pubkey,
    pub guard: Pubkey,
    pub floor_secs: i64,
    pub max_secs: i64,
}

#[event]
pub struct PendingCreated {
    pub pending: Pubkey,
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub recipient_owner: Pubkey,
    pub mint: Pubkey,
    pub amount: u64,
    pub nonce: u64,
    pub kind: u8,
    pub floor_ts: i64,
    pub max_ts: i64,
    pub is_self: bool,
}

#[event]
pub struct WindowChanged {
    pub pending: Pubkey,
    pub old_ts: i64,
    pub new_ts: i64,
    pub evidence_hash: [u8; 32],
    pub shortened: bool,
}

#[event]
pub struct Refunded {
    pub pending: Pubkey,
    /// 0 = owner, 1 = guard (Telegram cancel), 2 = agent
    pub by: u8,
    pub evidence_hash: [u8; 32],
    pub amount: u64,
}

#[event]
pub struct Released {
    pub pending: Pubkey,
    pub recipient_owner: Pubkey,
    pub amount: u64,
    pub cranker: Pubkey,
}

#[event]
pub struct AgentRevoked {
    pub vault: Pubkey,
}

// ---------------------------------------------------------------- errors

#[error_code]
pub enum E {
    #[msg("floor must be ≤ max ≤ 7 days")]
    BadSettings,
    #[msg("amount must be > 0")]
    ZeroAmount,
    #[msg("kind must be 0 (person) or 1 (business)")]
    BadKind,
    #[msg("vault balance too low")]
    InsufficientFunds,
    #[msg("only SOL and classic SPL tokens are accepted")]
    UnsupportedToken,
    #[msg("recipient cannot be the vault")]
    BadRecipient,
    #[msg("window already closed")]
    WindowClosed,
    #[msg("withdrawals to yourself always wait the full max")]
    SelfWithdrawal,
    #[msg("new release time outside [floor, max]")]
    BadTs,
    #[msg("evidence hash required")]
    NoEvidence,
    #[msg("signer not allowed")]
    Unauthorized,
    #[msg("auto-refund only for sends to a person")]
    NotAPerson,
    #[msg("release time not reached")]
    TooEarly,
    #[msg("overflow")]
    Overflow,
    #[msg("a SOL send must cover the rent-exempt minimum")]
    AmountTooSmall,
    #[msg("recipient token account is not the recipient's associated account")]
    BadRecipientAccount,
    #[msg("the money can only go back to the owner")]
    BadRefundAccount,
    #[msg("token account does not belong to this lane")]
    BadLaneAccount,
}
