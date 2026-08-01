const hre = require("hardhat");
const fs = require("fs");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("\n🚀 DEPLOYING V2 CONTRACTS TO BSC TESTNET\n");
  console.log("=".repeat(70));
  console.log("Deployer:", deployer.address);
  console.log("Balance:", hre.ethers.formatEther(await hre.ethers.provider.getBalance(deployer.address)), "BNB");
  console.log("=".repeat(70));

  const TOKEN_ADDRESS = "0xCdFA5406686691ff3f9850096C19F0e42dA1baa0";
  const VENUS_TESTNET = "0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c";
  const PANCAKE_ROUTER = "0xD99D1c33F9fC3444f8101754aBC46c52416550D1";

  console.log("\n📦 [1/3] Deploying DiamondWallStakingV2...");
  const Staking = await hre.ethers.getContractFactory("DiamondWallStakingV2");
  const staking = await Staking.deploy(TOKEN_ADDRESS);
  await staking.waitForDeployment();
  const stakingAddr = await staking.getAddress();
  console.log("✅ StakingV2:", stakingAddr);

  console.log("\n📦 [2/3] Deploying DiamondWallTreasuryV5...");
  const Treasury = await hre.ethers.getContractFactory("DiamondWallTreasuryV5");
  const treasury = await Treasury.deploy(TOKEN_ADDRESS, VENUS_TESTNET);
  await treasury.waitForDeployment();
  const treasuryAddr = await treasury.getAddress();
  console.log("✅ TreasuryV5:", treasuryAddr);

  console.log("\n📦 [3/3] Deploying LiquidityManagerV2...");
  const LM = await hre.ethers.getContractFactory("LiquidityManagerV2");
  const lm = await LM.deploy(TOKEN_ADDRESS, PANCAKE_ROUTER, PANCAKE_ROUTER, PANCAKE_ROUTER, PANCAKE_ROUTER);
  await lm.waitForDeployment();
  const lmAddr = await lm.getAddress();
  console.log("✅ LiquidityManagerV2:", lmAddr);

  console.log("\n🔗 WIRING CONTRACTS...");
  await (await treasury.setLiquidityManager(lmAddr)).wait();
  console.log("✅ Treasury → LM");
  await (await lm.setTreasury(treasuryAddr)).wait();
  console.log("✅ LM → Treasury");
  await (await treasury.authorizeSeller(deployer.address, true)).wait();
  console.log("✅ Deployer authorized as seller");

  console.log("\n" + "=".repeat(70));
  console.log("📋 DEPLOYMENT SUMMARY");
  console.log("=".repeat(70));
  console.log("StakingV2:         ", stakingAddr);
  console.log("TreasuryV5:        ", treasuryAddr);
  console.log("LiquidityManagerV2:", lmAddr);
  console.log("Token:             ", TOKEN_ADDRESS);
  console.log("=".repeat(70));

  const deployment = {
    network: "bscTestnet", chainId: 97,
    timestamp: new Date().toISOString(), deployer: deployer.address,
    contracts: { token: TOKEN_ADDRESS, stakingV2: stakingAddr, treasuryV5: treasuryAddr, liquidityManagerV2: lmAddr, venus: VENUS_TESTNET }
  };
  fs.mkdirSync("./deployments", { recursive: true });
  fs.writeFileSync(`./deployments/v2-testnet-${Date.now()}.json`, JSON.stringify(deployment, null, 2));
  fs.writeFileSync("./deployments/latest-v2-testnet.json", JSON.stringify(deployment, null, 2));
  console.log("\n✅ Saved to ./deployments/latest-v2-testnet.json\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
