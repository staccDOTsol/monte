import { PublicKey } from './_sol'
import { base64ToBytes, fetchLiveTorosolT22FeeBps, rpcCall, type WorkerEnv } from './_shared'
import { decodeMainnetBlenderVault } from './blender'
import {
  allocateDeployableEquity, BLENDER_BINARY_PROGRAM_ID, BLENDER_KERNEL_PROGRAM_ID, BLENDER_MAINNET_ACCOUNTS,
  BLENDER_VAULTS_PROGRAM_ID, BLENDER_VENUE_PROGRAM_ID, PREDICT_PM_AMM_PROGRAM_ID,
} from '../../src/lib/blenderInteropMath'

const upgradeableLoader = 'BPFLoaderUpgradeab1e11111111111111111111111'
const modes = ['cash_and_carry', 'clmm_delta_neutral', 'marginfi_hybrid_gamma']

export function calculateBlenderScenario(input: Record<string, unknown>, fee: number | null) {
  const mode = input.mode == null ? null : String(input.mode)
  if (mode !== null && !modes.includes(mode)) throw new Error('Unknown strategy mode')
  const assumptions: Record<string, string | number> = {}
  if (mode) assumptions.mode = mode
  function number(key: string, min = -Infinity, max = Infinity, integer = false) {
    const raw = input[key]
    if (raw == null) return null
    if ((typeof raw !== 'number' && typeof raw !== 'string') || String(raw).trim() === '') throw new Error('Invalid ' + key)
    const value = Number(raw)
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new Error('Invalid ' + key)
    assumptions[key] = value
    return value
  }
  const equity = number(input.equityAmount != null || input.equity == null ? 'equityAmount' : 'equity', 0, Number.MAX_SAFE_INTEGER / 1e6)
  const leverage = number('leverage', 1, 20)
  const wb = number('wbBps', 0, 10000, true)
  const weight = mode === 'cash_and_carry' ? 10000 : wb
  if (mode === 'cash_and_carry' && wb !== null && wb !== 10000) throw new Error('Cash and carry uses a 100% base weight')
  const reserve = number('reserveBufferBps', 0, 10000, true)
  const borrow = number('marginfiBorrowBps', 0, 10000, true)
  const hedge = number('outOfRangeHedgeBps', 0, 10000, true)
  const assumedFee = number('torosolT22FeeBps', 0, 10000, true)
  const navApr = number('torosolNavApyPct')
  const fundingApr = number('fundingAprPct')
  const lpApr = number('lpFeeAprPct')
  const borrowApr = number('marginfiBorrowAprPct')
  const alloc = mode && equity !== null && leverage !== null && weight !== null && reserve !== null
    ? allocateDeployableEquity(BigInt(Math.round(equity * 1e6)), reserve, Math.round(leverage * 10000), weight)
    : null
  const rate = assumedFee ?? fee
  const grossLp = alloc ? Number(alloc.targetLpEquity) / 1e6 : null
  const feeBound = grossLp !== null && weight !== null && rate !== null ? grossLp * weight / 10000 * rate / 10000 : null
  // The mint's fee cap is in base-token atoms. A rate alone cannot price that cap in USDC.
  const feeCost = feeBound === 0 || assumedFee !== null ? feeBound : null
  const borrowed = !mode || equity === null ? null : mode !== 'marginfi_hybrid_gamma' ? 0 : borrow !== null ? equity * borrow / 10000 : null
  const budget = !mode || equity === null ? null : mode === 'cash_and_carry' ? 0 : hedge !== null ? equity * hedge / 10000 : null
  const lp = grossLp !== null && borrowed !== null && budget !== null && feeCost !== null ? grossLp + borrowed - budget - feeCost : null
  if (lp !== null && lp < 0) throw new Error('Hedge budget exceeds LP allocation')
  const short = lp !== null && weight !== null ? lp * weight / 10000 : null
  const canProject = equity !== null && equity > 0 && lp !== null && short !== null && borrowed !== null && budget === 0 &&
    navApr !== null && fundingApr !== null && (mode === 'cash_and_carry' || lpApr !== null) && (borrowed === 0 || borrowApr !== null)
  const components = canProject ? {
    torosolNavYield: short / equity * navApr,
    clmmLpFees: mode === 'cash_and_carry' ? 0 : lp / equity * lpApr!,
    perpFunding: short / equity * fundingApr,
    marginfiBorrowCost: borrowed === 0 ? 0 : -borrowed / equity * borrowApr!,
    gammaHedgeDrag: 0,
  } : null
  return {
    resultType: Object.keys(assumptions).length ? 'explicit_scenario' : 'mainnet_observations',
    assumptions, mode, equityAmount: equity, torosolT22FeeBps: rate,
    torosolT22FeeOverride: assumedFee !== null, reserveAmount: alloc ? Number(alloc.reserveQuote) / 1e6 : null,
    fLpPct: alloc ? Number(alloc.fLpWad) / 1e7 : null, fPerpPct: alloc ? Number(alloc.fPerpWad) / 1e7 : null,
    t22InboundFeeCost: feeCost, t22InboundFeeUpperBound: feeBound,
    netDeployableAfterT22: alloc && feeCost !== null ? Number(alloc.deployableEquity) / 1e6 - feeCost : null,
    lpAllocation: lp, perpMarginAllocation: alloc ? Number(alloc.targetPerpEquity) / 1e6 : null,
    effectiveLpExposurePct: lp !== null && equity ? 100 * lp / equity : null,
    marginfiBorrowAmount: borrowed, outOfRangeHedgeBudget: budget, shortPerpNotional: short, regime: null,
    netDeltaBps: null, realizedAprPct: null, componentsAprPct: components,
    projectedNetAprPct: components ? Object.values(components).reduce((a, b) => a + b, 0) : null,
  }
}

export async function blenderScenario(env: WorkerEnv, input: Record<string, unknown>) {
  type Account = { data: [string, string]; owner: string; executable: boolean }
  const [fee, accounts] = await Promise.all([
    fetchLiveTorosolT22FeeBps(env),
    rpcCall<{context: {slot:number}; value: (Account | null)[]}>(env, 'getMultipleAccounts', [
      [BLENDER_MAINNET_ACCOUNTS.vault, BLENDER_KERNEL_PROGRAM_ID], { commitment: 'confirmed', encoding: 'base64' },
    ]).catch(() => null),
  ])
  const [vaultAcc, kernelAcc] = accounts?.value ?? []
  const vault = vaultAcc?.owner === BLENDER_VAULTS_PROGRAM_ID
    ? decodeMainnetBlenderVault(new PublicKey(BLENDER_MAINNET_ACCOUNTS.vault), base64ToBytes(vaultAcc.data[0])) : null
  const kernelExecutable = accounts ? Boolean(kernelAcc?.executable && kernelAcc.owner === upgradeableLoader) : null
  const result = calculateBlenderScenario(input, fee.bps)
  return {
    cluster: 'mainnet-beta', ...result, torosolT22FeeSource: result.torosolT22FeeOverride ? 'override' : fee.source,
    observations: { slot: accounts?.context.slot ?? null, transferFee: fee, kernelExecutable,
      vault: vault ? {address: vault.address.toBase58(), totalSharesRaw: vault.totalShares.toString(), lastNavQuoteRaw: vault.lastNavQuote.toString(),
        cumulativeRebalances: vault.cumulativeRebalances?.toString() ?? null, targetLeverageBps: vault.targetLeverageBps ?? null, strategyKind: vault.strategyKind ?? null} : null },
    programs: { blenderVaults: BLENDER_VAULTS_PROGRAM_ID, blenderBinary: BLENDER_BINARY_PROGRAM_ID,
      blenderVenue: BLENDER_VENUE_PROGRAM_ID, blenderKernel: kernelExecutable ? BLENDER_KERNEL_PROGRAM_ID : null, predictPmAmm: PREDICT_PM_AMM_PROGRAM_ID },
    configuredKernelProgramId: BLENDER_KERNEL_PROGRAM_ID, mainnetAccounts: BLENDER_MAINNET_ACCOUNTS,
  }
}

