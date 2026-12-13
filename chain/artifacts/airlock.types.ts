/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/airlock.json`.
 */
export type Airlock = {
  "address": "toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3",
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
          "name": "recipientOwner"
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
          "name": "recipientAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "recipientOwner"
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
      "name": "refund",
      "docs": [
        "Return the money — only ever into the owner's vault.",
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
          "name": "ownerRent",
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
          "name": "vaultAta",
          "docs": [
            "the only possible destination: derived, not chosen by the signer"
          ],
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
        "Anyone (crank): after release_ts, deliver to the recipient's token account."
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
          "name": "ownerRent",
          "writable": true
        },
        {
          "name": "recipientOwner",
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
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "recipientOwner"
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
      "args": []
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
      "name": "mintNotAllowed",
      "msg": "only USDC/USDT (6 decimals) are accepted"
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
