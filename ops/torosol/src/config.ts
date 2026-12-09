// Program ids the keeper core-health probe compares against.
// Taken from staccDOTsol/torosol src/config.ts at 95f6d2b. RPC URLs and
// keypair loaders from that file are not copied.
import { PublicKey } from '@solana/web3.js'

export const TOKEN_2022_PROGRAM = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const SANCTUM_STAKE_POOL_PROGRAM = new PublicKey('SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY')
export const ORCA_WHIRLPOOL_PROGRAM = new PublicKey('whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc')
