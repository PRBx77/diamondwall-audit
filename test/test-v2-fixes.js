const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  const d = JSON.parse(require("fs").readFileSync("./deployments/latest-v2-testnet.json"));

  const staking = await hre.ethers.getContractAt("DiamondWallStakingV2", d.contracts.stakingV2);
  const treasury = await hre.ethers.getContractAt("DiamondWallTreasuryV5", d.contracts.treasuryV5);
  const lm = await hre.ethers.getContractAt("LiquidityManagerV2", d.contracts.liquidityManagerV2);

  console.log("\n🧪 TESTING V2 SECURITY FIXES\n");
  console.log("=".repeat(70));

  let passed = 0, failed = 0;
  const test = (name, ok, detail = "") => {
    if (ok) { console.log(`✅ ${name}`); passed++; }
    else { console.log(`❌ ${name} ${detail}`); failed++; }
  };

  // === STAKING FIXES ===
  console.log("\n📦 STAKING V2 FIXES");
  console.log("-".repeat(70));

  // C-01: emergencyWithdrawAll con balance=0 debe revertir InvalidAmount
  try {
    await staking.emergencyWithdrawAll.staticCall();
    test("C-01 emergencyWithdraw con excedente=0 revierte", false, "no revirtió");
  } catch (e) {
    test("C-01 emergencyWithdraw con excedente=0 revierte", e.message.includes("InvalidAmount") || e.message.includes("revert"));
  }

  // Verificar que existe InsufficientRewardPool
  const stakingIface = staking.interface;
  test("C-02 error InsufficientRewardPool declarado",
    stakingIface.fragments.some(f => f.type === "error" && f.name === "InsufficientRewardPool"));

  // Ownable2Step
  test("Ownable2Step: pendingOwner() existe",
    stakingIface.fragments.some(f => f.name === "pendingOwner"));

  // === TREASURY FIXES ===
  console.log("\n📦 TREASURY V5 FIXES");
  console.log("-".repeat(70));

  const treasuryIface = treasury.interface;

  // H-01: ValueMismatch error
  test("H-01 error ValueMismatch declarado",
    treasuryIface.fragments.some(f => f.type === "error" && f.name === "ValueMismatch"));

  // Intentar recordSaleAndDeposit con msg.value != _bnbAmount
  try {
    await treasury.recordSaleAndDeposit.staticCall(deployer.address, hre.ethers.parseEther("1"), { value: 0 });
    test("H-01 recordSaleAndDeposit revierte con msg.value!=_bnbAmount", false, "no revirtió");
  } catch (e) {
    test("H-01 recordSaleAndDeposit revierte con msg.value!=_bnbAmount",
      e.message.includes("ValueMismatch") || e.message.includes("revert"));
  }

  // C-03: Timelock functions
  test("C-03 scheduleEmergencyWithdraw() existe",
    treasuryIface.fragments.some(f => f.name === "scheduleEmergencyWithdraw"));
  test("C-03 executeEmergencyWithdraw() existe",
    treasuryIface.fragments.some(f => f.name === "executeEmergencyWithdraw"));
  test("C-03 EMERGENCY_DELAY = 48h", (await treasury.EMERGENCY_DELAY()) === 172800n);

  // Ejecutar sin schedule debe revertir
  try {
    await treasury.executeEmergencyWithdraw.staticCall();
    test("C-03 executeEmergencyWithdraw sin schedule revierte", false, "no revirtió");
  } catch (e) {
    test("C-03 executeEmergencyWithdraw sin schedule revierte",
      e.message.includes("EmergencyNotScheduled") || e.message.includes("revert"));
  }

  // === LIQUIDITY MANAGER FIXES ===
  console.log("\n📦 LIQUIDITY MANAGER V2 FIXES");
  console.log("-".repeat(70));

  const lmIface = lm.interface;

  // H-05: slippageBps
  test("H-05 slippageBps = 500 (5%)", (await lm.slippageBps()) === 500n);
  test("H-05 MAX_SLIPPAGE_BPS = 2000 (20%)", (await lm.MAX_SLIPPAGE_BPS()) === 2000n);

  // Setter no permite > 20%
  try {
    await lm.setSlippage.staticCall(2500);
    test("H-05 setSlippage rechaza > 20%", false, "no revirtió");
  } catch (e) {
    test("H-05 setSlippage rechaza > 20%",
      e.message.includes("SlippageTooHigh") || e.message.includes("revert"));
  }

  // M-05: updateDEXRouter debe NO existir
  test("M-05 updateDEXRouter ELIMINADO",
    !lmIface.fragments.some(f => f.name === "updateDEXRouter"));

  // receive() debe revertir si no es treasury
  try {
    await deployer.sendTransaction({ to: d.contracts.liquidityManagerV2, value: hre.ethers.parseEther("0.001") });
    test("receive() con sender != treasury revierte", false, "no revirtió");
  } catch (e) {
    test("receive() con sender != treasury revierte", true);
  }

  // === RESULTADO ===
  console.log("\n" + "=".repeat(70));
  console.log(`📊 RESULT: ${passed} passed, ${failed} failed`);
  console.log("=".repeat(70) + "\n");

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
