# DiamondWall V2 — Post-Audit Fixes Applied

**Date:** 2026-07-31
**Reference audit:** AuditAid report by Tucker Sossaman (2026-07-31)
**Network:** BSC Mainnet (56)
**Deployer:** `0xf05D90C6c740DaAcbb3b3B2d253FEFfbdeB6bC9b`

---

## Summary

Following the AuditAid security review, DiamondWall deployed V2 contracts to BSC Mainnet with all technically valid findings addressed. All contracts are verified on BscScan and open-source.

**V1 status:** All V1 contracts (Staking, Treasury V4, Liquidity Manager) contain 0 DWALL and 0 BNB. No user funds at risk. V1 contracts are abandoned.

---

## New V2 Contracts (BSC Mainnet, verified)

| Contract | Address | BscScan |
|---|---|---|
| DiamondWallStakingV2 | `0x2e94Fa8459a8f00e7e14ED68E9861C052E09Dc0A` | [Verified](https://bscscan.com/address/0x2e94Fa8459a8f00e7e14ED68E9861C052E09Dc0A#code) |
| DiamondWallTreasuryV5 | `0x6905537228B3629E6d17721e86c3c8B3117c445f` | [Verified](https://bscscan.com/address/0x6905537228B3629E6d17721e86c3c8B3117c445f#code) |
| LiquidityManagerV2 | `0x982D2ec4c5237784201Ca123DEe405764B7AD48e` | [Verified](https://bscscan.com/address/0x982D2ec4c5237784201Ca123DEe405764B7AD48e#code) |

Unchanged (V1, no vulnerabilities requiring migration):
- DWALL Token: `0xd8Dbf478436A5770A274658ab424c66139142839`
- Presale: `0xbFF424a5992009C093f3b0D82741D35C2e9FB63D`
- Airdrop: `0xe18D2605bb2AEf257173AA0CcD60Bec036579F74`

---

## Findings Addressed

### STAKING V2 (`DiamondWallStaking_v2.sol`)

**C-01 — emergencyWithdrawAll could drain user principal**
- **Fix:** Function now only withdraws `balance - _totalStaked` (surplus above user principal). Reverts with `InvalidAmount` if surplus is zero.
- **Diff:** V1 lines 193-199 → V2 lines 200-208

**C-02 — Reward claims could consume other users' principal**
- **Fix:** `claimRewards()` now checks `balance > _totalStaked` and reverts with new `InsufficientRewardPool` error if the reward pool cannot cover the claim. Principal is strictly separated from rewards.
- **Diff:** V1 lines 89-98 → V2 lines 96-113

**Additional:** Upgraded from `Ownable` to `Ownable2Step` to prevent accidental ownership loss.

---

### TREASURY V5 (`DiamondWallTreasury_v5.sol`)

**H-01 — Sale accounting ignored actual BNB sent (msg.value)**
- **Fix:** `recordSaleAndDeposit()` now requires `msg.value == _bnbAmount`. Reverts with new `ValueMismatch` error.
- **Diff:** V4 line 105 → V5 line 112

**C-04 — Second deposit stole prior rate growth**
- **Fix:** Before increasing `depositedBNB` on repeat purchases, pending yields are settled (added to `totalClaimed`) and `lastClaimedRate` is refreshed to the current Venus rate. Prevents double-credit against the shared Venus pool.
- **Diff:** V4 lines 119-124 → V5 lines 128-139

**H-02 — Yield share credited even if Venus deposit was skipped**
- **Fix:** User's `depositedBNB` is only credited AFTER successful `venus.mint()`. Moved inside the successful-mint conditional block.
- **Diff:** V4 lines 119-124 → V5 lines 141-152

**H-03 — Venus mint error code ignored**
- **Fix:** `venus.mint()` return value is now captured and checked. Reverts with `VenusDepositFailed` if result != 0. Interface `IVenusBNB.mint()` updated to declare the uint256 return.
- **Diff:** V4 line 128 → V5 lines 145-146; `IVenusBNB.sol` updated

**C-03 — Owner could redeem Venus and withdraw treasury BNB instantly**
- **Fix:** Emergency functions split into schedule + execute pattern with 48h `EMERGENCY_DELAY` timelock:
  - `scheduleEmergencyWithdraw()` / `executeEmergencyWithdraw()`
  - `scheduleEmergencyRedeem()` / `executeEmergencyRedeemFromVenus()`
  - `cancelEmergencyWithdraw()` / `cancelEmergencyRedeem()`
- **Diff:** V4 lines 195-215 → V5 lines 235-296

**Additional:** Upgraded to `Ownable2Step`.

---

### LIQUIDITY MANAGER V2 (`LiquidityManager_v2.sol`)

**H-04 — Liquidity BNB orphaned then sent to owner**
- **Fix (auto-distribute):** `pendingBNB` is now decremented by the router-returned `amountETH` (actually used), not by the `poolBNB` sent. Approvals are also reset to 0 after each iteration.
- **Fix (createPool):** Refund is now computed as `msg.value - amountETH` (only the unused portion of this specific call), not `address(this).balance - pendingBNB`.
- **Diff:** V1 lines 111-152, 175-205 → V2 lines 122-175, 190-235

**H-05 — Auto-liquidity had zero slippage protection**
- **Fix:** Added configurable `slippageBps` (default 500 = 5%, max 2000 = 20%). Auto-distribute now uses `(poolTokens * (BPS_BASE - slippageBps)) / BPS_BASE` and same for ETH as `amountTokenMin` / `amountETHMin`. New `setSlippage()` setter with `SlippageTooHigh` revert if > MAX.
- **Diff:** V1 lines 133-140 → V2 lines 156-166

**M-05 — Owner could point DEX router at malicious contract**
- **Fix:** `updateDEXRouter()` function **ELIMINATED**. Routers are set once in the constructor and are immutable thereafter.
- **Diff:** V1 lines 231-235 removed in V2

**Additional protection — Orphaned BNB in `receive()`**
- **Fix:** `receive()` now reverts with `NotTreasury` if `msg.sender != treasury`, preventing orphan BNB from arbitrary senders that could be picked up by H-04's old refund logic.
- **Diff:** V1 lines 268-274 → V2 lines 326-334

**Additional:** Upgraded to `Ownable2Step`.

---

## Findings Not Addressed (with reasoning)

**M-01, M-02, M-03, M-04, M-06 (Medium)**
- These affect Presale / Airdrop contracts, which were NOT redeployed in this V2 cycle.
- Presale is currently paused pending public launch; findings will be re-evaluated in the pre-launch review.
- Airdrop's Sybil concern (M-04) is inherent to any public airdrop without KYC; mitigated in practice by `maxTotalClaims` cap.

---

## Validation

- **14/14 automated tests pass** on BSC Testnet before mainnet deploy
  - See `/test/test-v2-fixes.js`
- **All 3 V2 contracts verified on BscScan**
- **Compiler:** Solidity 0.8.20 (Paris EVM target)
- **Dependencies:** OpenZeppelin Contracts 5.x

---

## Reproducing the tests

```bash
git clone https://github.com/PRBx77/diamondwall-audit
cd diamondwall-audit
npm install
npx hardhat compile
npx hardhat run test/test-v2-fixes.js --network bscTestnet
```

---

## Contact

- Founder: PRB Ramos Benlloch
- Email: contact@diamondwallcoin.com
- Website: https://diamondwallcoin.com
- LinkedIn: https://linkedin.com/in/prb-r-b-8a8506420
