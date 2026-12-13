//! Airlock — a send to a stranger waits in a PDA escrow. An agent may only
//! shorten the wait down to the owner's floor, extend it up to the owner's max,
//! or return the money to the owner's vault. It can never send it anywhere else.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{
    self, CloseAccount, Mint, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3");

pub const USDC: Pubkey = pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
pub const USDT: Pubkey = pubkey!("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");

#[cfg(not(feature = "devnet"))]
pub const ALLOWED_MINTS: [Pubkey; 2] = [USDC, USDT];

/// Test build: our own 6-decimals test mint + Circle's devnet USDC.
#[cfg(feature = "devnet")]
pub const ALLOWED_MINTS: [Pubkey; 2] = [
    pubkey!("HMr2Rb7H2xjjXdTBFYKTFjmEk74fPqo98AQbZcqUC6QW"),
    pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"),
];

/// Upper bound for the owner's max window: 7 days.
pub const MAX_WINDOW: i64 = 7 * 24 * 3600;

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

    /// Return the money — only ever into the owner's vault.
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
        move_and_close(
            &ctx.accounts.token_program,
            &ctx.accounts.mint,
            &ctx.accounts.escrow,
            &ctx.accounts.vault_ata.to_account_info(),
            &ctx.accounts.pending,
            &ctx.accounts.owner_rent.to_account_info(),
        )?;
        emit!(Refunded { pending: pending_key, by, evidence_hash, amount });
        Ok(())
    }

    /// Anyone (crank): after release_ts, deliver to the recipient's token account.
    pub fn release(ctx: Context<Release>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.pending;
        require!(now >= p.release_ts, E::TooEarly);
        let (pending_key, amount, recipient) = (p.key(), p.amount, p.recipient_owner);
        move_and_close(
            &ctx.accounts.token_program,
            &ctx.accounts.mint,
            &ctx.accounts.escrow,
            &ctx.accounts.recipient_ata.to_account_info(),
            &ctx.accounts.pending,
            &ctx.accounts.owner_rent.to_account_info(),
        )?;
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
    #[account(
        constraint = ALLOWED_MINTS.contains(&mint.key()) @ E::MintNotAllowed,
        constraint = mint.decimals == 6 @ E::MintNotAllowed,
    )]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = vault,
              associated_token::token_program = token_program)]
    pub vault_ata: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: any wallet chosen by the owner; cannot be the vault PDA itself
    #[account(constraint = recipient_owner.key() != vault.key() @ E::BadRecipient)]
    pub recipient_owner: UncheckedAccount<'info>,
    #[account(init, payer = owner, space = 8 + Pending::INIT_SPACE,
              seeds = [b"pending", vault.key().as_ref(), &vault.next_nonce.to_le_bytes()], bump)]
    pub pending: Account<'info, Pending>,
    #[account(init, payer = owner, associated_token::mint = mint, associated_token::authority = pending,
              associated_token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    #[account(init_if_needed, payer = owner, associated_token::mint = mint,
              associated_token::authority = recipient_owner, associated_token::token_program = token_program)]
    pub recipient_ata: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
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
    #[account(mut, has_one = vault, has_one = mint, close = owner_rent)]
    pub pending: Account<'info, Pending>,
    /// CHECK: rent goes back to the vault owner
    #[account(mut, address = vault.owner @ E::Unauthorized)]
    pub owner_rent: UncheckedAccount<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = pending,
              associated_token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    /// the only possible destination: derived, not chosen by the signer
    #[account(mut, associated_token::mint = mint, associated_token::authority = vault,
              associated_token::token_program = token_program)]
    pub vault_ata: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct Release<'info> {
    #[account(mut)]
    pub cranker: Signer<'info>,
    pub vault: Account<'info, Vault>,
    #[account(mut, has_one = vault, has_one = mint, has_one = recipient_owner, close = owner_rent)]
    pub pending: Account<'info, Pending>,
    /// CHECK: rent goes back to the vault owner
    #[account(mut, address = vault.owner @ E::Unauthorized)]
    pub owner_rent: UncheckedAccount<'info>,
    /// CHECK: checked against Pending.recipient_owner via has_one
    pub recipient_owner: UncheckedAccount<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = pending,
              associated_token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    #[account(init_if_needed, payer = cranker, associated_token::mint = mint,
              associated_token::authority = recipient_owner, associated_token::token_program = token_program)]
    pub recipient_ata: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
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
    #[msg("only USDC/USDT (6 decimals) are accepted")]
    MintNotAllowed,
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
}
