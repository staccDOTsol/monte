import { createHash } from 'node:crypto'
import fs from 'node:fs'
import bs58 from 'bs58'
import { AccountInfo, Connection, Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { DEPLOYMENT_FILE, ORCA_WHIRLPOOL_PROGRAM, RPC_URL, SANCTUM_STAKE_POOL_PROGRAM, TOKEN_2022_PROGRAM, WSOL_MINT, loadDeployment, loadManagerKeypair } from './config'
import { deriveAta, derivePositionPda, ixOpenPositionWithTokenExtensions, parsePosition, parseWhirlpool } from './whirlpool'

import { ixUpdateStakePoolBalance, ixUpdateValidatorListBalance, ixWithdrawSol, parseStakePoolData, parseValidatorListData, validatorStakePairs } from './sanctum'

const journal = DEPLOYMENT_FILE + '.flagship-repair'
const lock = journal + '.lock'
const reserve = 250_000_000
const discriminator = createHash('sha256').update('account:Position').digest().subarray(0,8)
const same = (a: Buffer, b: PublicKey) => a.equals(b.toBuffer())
const read = (f: string) => JSON.parse(fs.readFileSync(f,'utf8'))
const atomic = (f: string, value: object) => {
  const tmp = f + '.new.' + process.pid
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try { fs.writeFileSync(fd, JSON.stringify(value,null,2)+'\n'); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp,f)
}
export function positionStatus(accounts: Array<AccountInfo<Buffer>|null>, pool: PublicKey, manager: PublicKey, mint: PublicKey) {
  const [p, m, a] = accounts
  if (!p && !m && !a) return 'absent'
  if (!p || !m || !a || !p.owner.equals(ORCA_WHIRLPOOL_PROGRAM) || p.data.length < 144 ||
      !p.data.subarray(0,8).equals(discriminator) || !m.owner.equals(TOKEN_2022_PROGRAM) ||
      m.data.length < 82 || m.data.readBigUInt64LE(36) !== 1n || m.data[44] !== 0 || m.data[45] !== 1 ||
      !a.owner.equals(TOKEN_2022_PROGRAM) || a.data.length < 165 || !same(a.data.subarray(0,32),mint) ||
      !same(a.data.subarray(32,64),manager) || a.data.readBigUInt64LE(64) !== 1n || a.data[108] !== 1 ||
      a.data.readUInt32LE(72) !== 0 ||
      (a.data.readUInt32LE(129) !== 0 && !same(a.data.subarray(133,165),manager))) return 'invalid'
  const pos = parsePosition(p.data)
  return pos.whirlpool.equals(pool) && pos.positionMint.equals(mint) ? 'live' : 'invalid'
}
export function chooseRepair(current: string, livePositionExists: boolean, recorded: boolean, next: string) {
  if (current === 'live') return 'noop'
  if (current === 'invalid' || livePositionExists) return 'blocked'
  if (!recorded) return 'plan'
  if (next === 'live') return 'adopt'
  return next === 'absent' ? 'resume' : 'blocked'
}
async function main() {
  const execute = process.argv.includes('--execute')
  const redeemAtoms = process.argv.includes('--redeem-manager-toro') ? 51_322_223n : 0n
  const capArg = process.argv.find(x => x.startsWith('--max-lamports='))
  const cap = Number(capArg?.split('=')[1] ?? 0)
  if (execute && (!Number.isSafeInteger(cap) || cap <= 0 || cap > 20_000_000)) throw Error('execution requires --max-lamports between 1 and 20000000')
  if (execute) fs.mkdirSync(lock,{mode:0o700})
  try {
    const d = loadDeployment()
    if (!d || d.network !== 'mainnet-beta' || !d.position || !d.positionMint || !d.positionTokenAccount ||
        !d.whirlpool || !d.orcaConfig || !d.tickSpacing) throw Error('incomplete flagship deployment')
    const [pool,manager,toro,stake,original] = [d.whirlpool,d.manager,d.mint,d.stakePool,d.positionMint].map(x=>new PublicKey(x))
    const connection = new Connection(RPC_URL,'finalized')
    if (await connection.getGenesisHash() !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw Error('not Solana mainnet')
    const keys = (mint: PublicKey) => [derivePositionPda(mint),mint,deriveAta(manager,mint,TOKEN_2022_PROGRAM)]
    const current = [new PublicKey(d.position),original,new PublicKey(d.positionTokenAccount)]
    if (!keys(original).every((k,i)=>k.equals(current[i]))) throw Error('configured position and custody do not match derived addresses')
    const [w,t,sp,wallet,...existing] = await connection.getMultipleAccountsInfo([pool,toro,stake,manager,...current],'finalized')
    if (!w?.owner.equals(ORCA_WHIRLPOOL_PROGRAM) || w.data.length !== 653 || !t?.owner.equals(TOKEN_2022_PROGRAM)
      || !sp?.owner.equals(SANCTUM_STAKE_POOL_PROGRAM) || !wallet || wallet.executable ||
      wallet.owner.toBase58() !== '11111111111111111111111111111111' || wallet.data.length !== 0) throw Error('core pool/mint/manager validation failed')
    const whirl = parseWhirlpool(w.data)
    if (!whirl.whirlpoolsConfig.equals(new PublicKey(d.orcaConfig)) || ![whirl.tokenMintA,whirl.tokenMintB].some(k=>k.equals(toro)) ||
      ![whirl.tokenMintA,whirl.tokenMintB].some(k=>k.equals(WSOL_MINT)) || whirl.tickSpacing !== d.tickSpacing) throw Error('wrong flagship pool')
    const currentState = positionStatus(existing,pool,manager,original)
    if (currentState === 'live') { console.log(JSON.stringify({status:'noop_already_live',position:d.position})); return }
    if (currentState === 'invalid') throw Error('configured custody is inconsistent; will not replace')
    const prior = fs.existsSync(journal) ? read(journal) : null
    if (prior && (prior.pool !== d.whirlpool || prior.manager !== d.manager || prior.previousPosition !== d.position)) throw Error('journal does not match current deployment')
    const midpoint = Math.floor(whirl.tickCurrentIndex/whirl.tickSpacing)*whirl.tickSpacing
    const tickLower = prior?.tickLower ?? midpoint - 3*whirl.tickSpacing
    const tickUpper = prior?.tickUpper ?? midpoint + 3*whirl.tickSpacing
    if (!Number.isInteger(tickLower) || !Number.isInteger(tickUpper) || tickLower < -443636 || tickUpper > 443636 ||
        tickLower >= tickUpper || tickLower%whirl.tickSpacing || tickUpper%whirl.tickSpacing) throw Error('invalid aligned range')
    let signer = prior ? Keypair.fromSecretKey(Uint8Array.from(prior.mintKey)) : null
    const priorStatus = signer ? positionStatus(await connection.getMultipleAccountsInfo(keys(signer.publicKey),'finalized'),pool,manager,signer.publicKey) : 'absent'
    if (priorStatus === 'invalid') throw Error('pending position custody does not validate')
    const decision = chooseRepair(currentState,false,!!prior,priorStatus)
    const status = decision === 'adopt' ? 'finalized_pending_adoption' : wallet.lamports < reserve ? 'blocked_reserve' : 'plan'
    if (!execute) { console.log(JSON.stringify({status,pool:d.whirlpool,manager:d.manager,balanceLamports:wallet.lamports,reserveLamports:reserve,tickLower,tickUpper,liquidityDeposit:0})); return }
    const adopt = async (positionMint: PublicKey) => {
      const pending = keys(positionMint)
      if (positionStatus(await connection.getMultipleAccountsInfo(pending,'finalized'),pool,manager,positionMint) !== 'live') throw Error('finalized position/custody verification failed; journal retained')
      const latest = loadDeployment()
      if (!latest || latest.position !== d.position || latest.whirlpool !== d.whirlpool || latest.manager !== d.manager || latest.mint !== d.mint ||
          latest.positionMint !== d.positionMint || latest.positionTokenAccount !== d.positionTokenAccount) throw Error('deployment changed; journal retained')
      atomic(DEPLOYMENT_FILE,{...latest,position:pending[0].toBase58(),positionMint:positionMint.toBase58(),positionTokenAccount:pending[2].toBase58()})
      console.log(JSON.stringify({status:'adopted',position:pending[0].toBase58(),liquidityDeposit:0}))
    }
    if (signer && priorStatus === 'live') { await adopt(signer.publicKey); return }
    if (!redeemAtoms && wallet.lamports - cap < reserve) throw Error('manager reserve would be violated; no transaction sent')
    if (prior && (prior.redeemAtoms ?? '0') !== String(redeemAtoms)) throw Error('redemption setting differs from pending attempt')
    if (prior?.signature) {
      const receipt = (await connection.getSignatureStatuses([prior.signature],{searchTransactionHistory:true})).value[0]
      if (receipt?.err && receipt.confirmationStatus === 'finalized') {
        // The exact previous attempt failed. A retry must still use the original mint.
      } else {
        // Do not issue a new transaction after a timeout or ambiguous response.
        throw Error('previous attempt not reconciled; no second send (inspect saved signature)')
      }
    }
    // Never adopt an unrelated position or open a duplicate after an unrecorded open.
    const accounts = await connection.getParsedTokenAccountsByOwner(manager,{programId:TOKEN_2022_PROGRAM},'finalized')
    const candidates = accounts.value.filter(a=>a.account.data.parsed.info.tokenAmount.amount==='1' && a.account.data.parsed.info.tokenAmount.decimals===0)
      .map(a=>derivePositionPda(new PublicKey(a.account.data.parsed.info.mint)))
    for(let i=0;i<candidates.length;i+=90) {
      if((await connection.getMultipleAccountsInfo(candidates.slice(i,i+90),'finalized')).some(a=>a?.owner.equals(ORCA_WHIRLPOOL_PROGRAM)
        && a.data.subarray(0,8).equals(discriminator) && same(a.data.subarray(8,40),pool))) throw Error('an existing manager position needs explicit selection; no new open')
    }
    signer ??= Keypair.generate()
    const mint = signer.publicKey
    const managerSigner = loadManagerKeypair()
    if (!managerSigner.publicKey.equals(manager)) throw Error('local signer does not match configured manager')
    const budget = await connection.getBalance(manager,'finalized')
    if (!redeemAtoms && budget - cap < reserve) throw Error('manager reserve would be violated at current balance')
    const funding = []
    if (redeemAtoms) {
      const s = parseStakePoolData(sp.data)
      const source = deriveAta(manager,toro,TOKEN_2022_PROGRAM)
      const [tokens,validators] = await connection.getMultipleAccountsInfo([source,s.validatorList],'finalized')
      if (!tokens?.owner.equals(TOKEN_2022_PROGRAM) || tokens.data.length < 165 ||
          !same(tokens.data.subarray(0,32),toro) || !same(tokens.data.subarray(32,64),manager) ||
          tokens.data[108] !== 1 || tokens.data.readBigUInt64LE(64) < redeemAtoms ||
          !validators?.owner.equals(SANCTUM_STAKE_POOL_PROGRAM)) throw Error('manager-owned redemption balance or validator list changed')
      const pairs = validatorStakePairs(stake,parseValidatorListData(validators.data))
      if (pairs.length > 5) throw Error('stake refresh does not fit one guarded transaction')
      funding.push(ixUpdateValidatorListBalance({stakePool:stake,validatorList:s.validatorList,reserveStake:s.reserveStake,validatorPairs:pairs,noMerge:true}),
        ixUpdateStakePoolBalance({stakePool:stake,validatorList:s.validatorList,reserveStake:s.reserveStake,managerFeeAccount:s.managerFeeAccount,poolMint:toro}),
        ixWithdrawSol({stakePool:stake,reserveStake:s.reserveStake,burner:manager,burnerTokenAccount:source,recipientSol:manager,managerFeeAccount:s.managerFeeAccount,poolMint:toro,poolTokens:redeemAtoms}))
    }
    const bh = await connection.getLatestBlockhash('finalized')
    const ix = ixOpenPositionWithTokenExtensions({funder:manager,owner:manager,positionMint:mint,whirlpool:pool,tickLowerIndex:tickLower,tickUpperIndex:tickUpper,withTokenMetadata:!redeemAtoms})
    // A round-trip between our payer and a fresh signer proves the floor inside
    // the transaction. Both transfers succeed together or all changes revert.
    const floorCheck = redeemAtoms ? Keypair.generate() : undefined
    const floorIxs = floorCheck ? [
      SystemProgram.transfer({fromPubkey:manager,toPubkey:floorCheck.publicKey,lamports:reserve+100_000}),
      SystemProgram.transfer({fromPubkey:floorCheck.publicKey,toPubkey:manager,lamports:reserve+100_000}),
    ] : []
    const tx = new VersionedTransaction(new TransactionMessage({payerKey:manager,recentBlockhash:bh.blockhash,instructions:[...funding,ix,...floorIxs]}).compileToV0Message())
    const fee = (await connection.getFeeForMessage(tx.message,'finalized')).value
    tx.sign([managerSigner,signer,...(floorCheck ? [floorCheck] : [])])
    const simulation = await connection.simulateTransaction(tx,{sigVerify:true,commitment:'finalized',accounts:{encoding:'base64',addresses:[manager,...keys(mint)].map(k=>k.toBase58())}})
    if (simulation.value.err || !simulation.value.accounts || simulation.value.accounts.some(a=>!a) || fee === null) throw Error('empty-position simulation failed; nothing sent')
    const rent = simulation.value.accounts.slice(1).reduce((n,a)=>n+(a?.lamports ?? 0),0)
    const after = simulation.value.accounts[0]?.lamports ?? 0
    if (rent + fee > cap || after < reserve + (redeemAtoms ? 100_000 : 0) ||
        (!redeemAtoms && (await connection.getBalance(manager,'finalized')) - cap < reserve))
      throw Error('simulated open exceeds cap or reserve; nothing sent')
    console.log(JSON.stringify({status:'preflight_passed',simulatedBalance:after,rentAndFee:rent+fee,redeemAtoms:String(redeemAtoms)}))
    const signature = bs58.encode(tx.signatures[0])
    atomic(journal,{pool:d.whirlpool,manager:d.manager,previousPosition:d.position,mintKey:[...signer.secretKey],tickLower,tickUpper,signature,redeemAtoms:String(redeemAtoms),lastValidBlockHeight:bh.lastValidBlockHeight})
    console.log(JSON.stringify({status:'signature_recorded',signature}))
    const returned = await connection.sendRawTransaction(tx.serialize(),{skipPreflight:false,preflightCommitment:'finalized',maxRetries:0})
    if (returned !== signature) throw Error('unexpected submission signature; journal retained')
    const confirmation = await connection.confirmTransaction({...bh,signature},'finalized')
    if (confirmation.value.err) throw Error('position transaction failed; journal retained')
    await adopt(mint)
  } finally { if (execute) fs.rmdirSync(lock) }
}
if (import.meta.main) main().catch(e=>{console.error(String(e).replace(/https?:\/\/[^\s]+/g,'[RPC]'));process.exitCode=1})


