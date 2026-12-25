/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/airlock.json`.
 */
export type Airlock = {
  "address": "CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx",
  "metadata": {
    "name": "airlock",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Airlock: sends to strangers stay reversible exactly as long as the data says"
  },
  "instructions": [
    {
      "name": "createPending",
      "docs": [
        "Owner sends `amount` from the vault into a fresh escrow for `recipient_owner`.",
        "kind: 0 = a person (auto-refund possible), 1 = a business/service (never auto-refunded)."
      ],
      "discriminator": [
        36,
        75,
        74,
        125,
        254,
        138,
        85,
        131
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "vaultAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vault"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "recipientOwner",
          "docs": [
            "(an executable account cannot receive SOL, so the send could never land)"
          ]
        },
        {
          "name": "pending",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              },
              {
                "kind": "account",
                "path": "vault.nextNonce",
                "account": "vault"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "pending"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        },
        {
          "name": "kind",
          "type": "u8"
        }
      ]
    },
    {
      "name": "extend",
      "docs": [
        "Agent: hold longer — never beyond the owner's max."
      ],
      "discriminator": [
        228,
        127,
        0,
        1,
        227,
        154,
        54,
        168
      ],
      "accounts": [
        {
          "name": "agent",
          "signer": true
        },
        {
          "name": "vault",
          "relations": [
            "pending"
          ]
        },
        {
          "name": "pending",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "newTs",
          "type": "i64"
        },
        {
          "name": "evidenceHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "initVault",
      "docs": [
        "Create the owner's vault. Settings are immutable afterwards (a change = a new vault);",
        "the only later change is `revoke_agent`, which tightens."
      ],
      "discriminator": [
        77,
        79,
        85,
        150,
        33,
        217,
        52,
        106
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "floorSecs",
          "type": "i64"
        },
        {
          "name": "maxSecs",
          "type": "i64"
        },
        {
          "name": "agent",
          "type": "pubkey"
        },
        {
          "name": "guard",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "openLane",
      "docs": [
        "Anyone (crank): turn everything of one token that lies on a lane into a normal send to the",
        "lane's recipient. The caller lends the rent and gets it back when the send ends.",
        "SOL is taken from the lane itself; `lane_ata` holds tokens (and wSOL, if somebody sent that)."
      ],
      "discriminator": [
        46,
        135,
        95,
        37,
        65,
        18,
        53,
        84
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "vault.owner",
                "account": "vault"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "recipientOwner",
          "docs": [
            "and not the owner (paying yourself through a lane would only be a way around the self-send rule)"
          ]
        },
        {
          "name": "lane",
          "writable": true
        },
        {
          "name": "laneAta",
          "docs": [
            "the lane's associated token account (checked in the handler); may be left out for SOL"
          ],
          "writable": true,
          "optional": true
        },
        {
          "name": "pending",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "vault"
              },
              {
                "kind": "account",
                "path": "vault.laneNonce",
                "account": "vault"
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "pending"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": "u8"
        }
      ]
    },
    {
      "name": "refund",
      "docs": [
        "Return the money — only ever to the owner: a send from the vault goes back into the vault, a send",
        "that came through a lane goes back to the owner's wallet (tokens: its associated token account).",
        "owner: any time before release. guard (Telegram \"cancel\" key): same, on the owner's behalf.",
        "agent: only for sends to a person, never for withdrawals to self."
      ],
      "discriminator": [
        2,
        96,
        183,
        251,
        63,
        208,
        46,
        46
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "relations": [
            "pending"
          ]
        },
        {
          "name": "pending",
          "writable": true
        },
        {
          "name": "rentTo",
          "writable": true
        },
        {
          "name": "mint",
          "relations": [
            "pending"
          ]
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "pending"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "refundTo",
          "writable": true
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "evidenceHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "release",
      "docs": [
        "Anyone (crank): after release_ts, deliver to the recipient. Tokens go to the recipient's",
        "associated token account (the crank creates it first if needed); SOL goes straight to the wallet."
      ],
      "discriminator": [
        253,
        249,
        15,
        206,
        28,
        127,
        193,
        241
      ],
      "accounts": [
        {
          "name": "cranker",
          "writable": true,
          "signer": true
        },
        {
          "name": "vault",
          "relations": [
            "pending"
          ]
        },
        {
          "name": "pending",
          "writable": true
        },
        {
          "name": "rentTo",
          "writable": true
        },
        {
          "name": "recipientOwner",
          "writable": true,
          "relations": [
            "pending"
          ]
        },
        {
          "name": "mint",
          "relations": [
            "pending"
          ]
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "pending"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "recipientAta",
          "docs": [
            "SOL: unused, pass the recipient wallet again"
          ],
          "writable": true
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": []
    },
    {
      "name": "rescueLane",
      "docs": [
        "Owner: take back tokens that lie on a lane and cannot become a send (Token-2022, for example).",
        "Only ever into the owner's own associated token account."
      ],
      "discriminator": [
        57,
        108,
        83,
        70,
        223,
        80,
        57,
        75
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "recipientOwner"
        },
        {
          "name": "lane"
        },
        {
          "name": "laneAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "lane"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "ownerAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": "u8"
        }
      ]
    },
    {
      "name": "revokeAgent",
      "docs": [
        "Owner: remove the agent immediately (tightening). Pending sends flow to their release_ts."
      ],
      "discriminator": [
        227,
        60,
        209,
        125,
        240,
        117,
        163,
        73
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "revokeGuard",
      "docs": [
        "Owner: remove the Telegram guard key immediately (tightening)."
      ],
      "discriminator": [
        43,
        31,
        102,
        177,
        149,
        125,
        139,
        201
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true,
          "relations": [
            "vault"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "shorten",
      "docs": [
        "Agent: land earlier — never below the owner's floor."
      ],
      "discriminator": [
        189,
        122,
        28,
        217,
        226,
        186,
        115,
        92
      ],
      "accounts": [
        {
          "name": "agent",
          "signer": true
        },
        {
          "name": "vault",
          "relations": [
            "pending"
          ]
        },
        {
          "name": "pending",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "newTs",
          "type": "i64"
        },
        {
          "name": "evidenceHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "pending",
      "discriminator": [
        36,
        180,
        147,
        170,
        72,
        175,
        173,
        126
      ]
    },
    {
      "name": "vault",
      "discriminator": [
        211,
        8,
        232,
        43,
        2,
        152,
        117,
        119
      ]
    }
  ],
  "events": [
    {
      "name": "agentRevoked",
      "discriminator": [
        12,
        251,
        249,
        166,
        122,
        83,
        162,
        116
      ]
    },
    {
      "name": "pendingCreated",
      "discriminator": [
        102,
        221,
        227,
        180,
        16,
        127,
        15,
        171
      ]
    },
    {
      "name": "refunded",
      "discriminator": [
        35,
        103,
        149,
        246,
        196,
        123,
        221,
        99
      ]
    },
    {
      "name": "released",
      "discriminator": [
        232,
        229,
        255,
        136,
        101,
        189,
        15,
        220
      ]
    },
    {
      "name": "vaultCreated",
      "discriminator": [
        117,
        25,
        120,
        254,
        75,
        236,
        78,
        115
      ]
    },
    {
      "name": "windowChanged",
      "discriminator": [
        213,
        155,
        224,
        241,
        149,
        125,
        40,
        62
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "badSettings",
      "msg": "floor must be ≤ max ≤ 7 days"
    },
    {
      "code": 6001,
      "name": "zeroAmount",
      "msg": "amount must be > 0"
    },
    {
      "code": 6002,
      "name": "badKind",
      "msg": "kind must be 0 (person) or 1 (business)"
    },
    {
      "code": 6003,
      "name": "insufficientFunds",
      "msg": "vault balance too low"
    },
    {
      "code": 6004,
      "name": "unsupportedToken",
      "msg": "only SOL and classic SPL tokens are accepted"
    },
    {
      "code": 6005,
      "name": "badRecipient",
      "msg": "recipient cannot be the vault"
    },
    {
      "code": 6006,
      "name": "windowClosed",
      "msg": "window already closed"
    },
    {
      "code": 6007,
      "name": "selfWithdrawal",
      "msg": "withdrawals to yourself always wait the full max"
    },
    {
      "code": 6008,
      "name": "badTs",
      "msg": "new release time outside [floor, max]"
    },
    {
      "code": 6009,
      "name": "noEvidence",
      "msg": "evidence hash required"
    },
    {
      "code": 6010,
      "name": "unauthorized",
      "msg": "signer not allowed"
    },
    {
      "code": 6011,
      "name": "notAPerson",
      "msg": "auto-refund only for sends to a person"
    },
    {
      "code": 6012,
      "name": "tooEarly",
      "msg": "release time not reached"
    },
    {
      "code": 6013,
      "name": "overflow",
      "msg": "overflow"
    },
    {
      "code": 6014,
      "name": "amountTooSmall",
      "msg": "a SOL send must cover the rent-exempt minimum"
    },
    {
      "code": 6015,
      "name": "badRecipientAccount",
      "msg": "recipient token account is not the recipient's associated account"
    },
    {
      "code": 6016,
      "name": "badRefundAccount",
      "msg": "the money can only go back to the owner"
    },
    {
      "code": 6017,
      "name": "badLaneAccount",
      "msg": "token account does not belong to this lane"
    }
  ],
  "types": [
    {
      "name": "agentRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "vault",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "pending",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "recipientOwner",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "createdTs",
            "type": "i64"
          },
          {
            "name": "floorTs",
            "type": "i64"
          },
          {
            "name": "maxTs",
            "type": "i64"
          },
          {
            "name": "releaseTs",
            "type": "i64"
          },
          {
            "name": "isSelf",
            "type": "bool"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "evidenceHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "decisions",
            "type": "u16"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "fromLane",
            "docs": [
              "came through a lane: a return goes to the owner's wallet instead of the vault"
            ],
            "type": "bool"
          },
          {
            "name": "rentTo",
            "docs": [
              "who lent the rent of this account and its escrow, and gets it back"
            ],
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "pendingCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pending",
            "type": "pubkey"
          },
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "recipientOwner",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "floorTs",
            "type": "i64"
          },
          {
            "name": "maxTs",
            "type": "i64"
          },
          {
            "name": "isSelf",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "refunded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pending",
            "type": "pubkey"
          },
          {
            "name": "by",
            "docs": [
              "0 = owner, 1 = guard (Telegram cancel), 2 = agent"
            ],
            "type": "u8"
          },
          {
            "name": "evidenceHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "released",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pending",
            "type": "pubkey"
          },
          {
            "name": "recipientOwner",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "cranker",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "vault",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "agent",
            "type": "pubkey"
          },
          {
            "name": "guard",
            "type": "pubkey"
          },
          {
            "name": "floorSecs",
            "type": "i64"
          },
          {
            "name": "maxSecs",
            "type": "i64"
          },
          {
            "name": "nextNonce",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "laneNonce",
            "docs": [
              "number of the next send that comes through a lane (see LANE_NONCE_BASE)"
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "vaultCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "agent",
            "type": "pubkey"
          },
          {
            "name": "guard",
            "type": "pubkey"
          },
          {
            "name": "floorSecs",
            "type": "i64"
          },
          {
            "name": "maxSecs",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "windowChanged",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pending",
            "type": "pubkey"
          },
          {
            "name": "oldTs",
            "type": "i64"
          },
          {
            "name": "newTs",
            "type": "i64"
          },
          {
            "name": "evidenceHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "shortened",
            "type": "bool"
          }
        ]
      }
    }
  ]
};
