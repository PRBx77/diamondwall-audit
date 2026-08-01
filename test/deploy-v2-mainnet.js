const hre = require("hardhat");
const fs = require("fs");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  const gp = hre.ethers.parseUnits("1", "gwei");
  console.log("\n🚀 DEPLOYING V2 CONTRACTS TO BSC MAINNET (1 gwei)\n");
  console.log("=".repeat(70));
  console.log("Deployer:", deployer.address);
  console.log("Balance:", hre.ethers.formatEther(await hre.ethers.provider.getBalance(deployer.address)), "BNB");
  console.log("=".repeat(70));

  const TOKEN_ADDRESS = "0xd8Dbf478436A5770A274658ab424c66139142839";
  const VENUS_MAINNET = "0xA07c5b74C9B40447a954e1466938b865b6BBea36";
  const PANCAKE_ROUTER = "0x10ED43C718714eb63d5aA57B78B54704E256024E";
  const BISWAP_ROUTER = "0x3a6d8cA21D1CF76F653A67577FA0D27453350dD8";
  const APESWAP_ROUTER = "0xcF0feBd3f17CEf5b47b0cD257aCf6025c5BFf3b7";
  const BABYSWAP_ROUTER = "0x325E343f1dE602396E256B67eFd1F61C3A6B38Bd";
  const PRESALE_EXISTING = "0xbFF424a5992009C093f3b0D82741D35C2e9FB63D";
  const AIRDROP_EXISTING = "0xe18D2605bb2AEf257173AA0CcD60Bec036579F74";

  console.log("\n📦 [1/3] Deploying DiamondWallStakingV2...");
  const Staking = await hre.ethers.getContractFactory("DiamondWallStakingV2");
  const staking = await Staking.deploy(TOKEN_ADDRESS, { gasPrice: gp });
  await staking.waitForDeployment();
  const stakingAddr = await staking.getAddress();
  console.log("✅ StakingV2:", stakingAddr);
  await new Promise(r => setTimeout(r, 3000));

  console.log("\n📦 [2/3] Deploying DiamondWallTreasuryV5...");
  const Treasury = await hre.ethers.getContractFactory("DiamondWallTreasuryV5");
  const treasury = await Treasury.deploy(TOKEN_ADDRESS, VENUS_MAINNET, { gasPrice: gp });
  await treasury.waitForDeployment();
  const treasuryAddr = await treasury.getAddress();
  console.log("✅ TreasuryV5:", treasuryAddr);
  await new Promise(r => setTimeout(r, 3000));

  console.log("\n📦 [3/3] Deploying LiquidityManagerV2...");
  const LM = await hre.ethers.getContractFactory("LiquidityManagerV2");
  const lm = await LM.deploy(TOKEN_ADDRESS, PANCAKE_ROUTER, BISWAP_ROUTER, APESWAP_ROUTER, BABYSWAP_ROUTER, { gasPrice: gp });
  await lm.waitForDeployment();
  const lmAddr = await lm.getAddress();
  console.log("✅ LiquidityManagerV2:", lmAddr);
  await new Promise(r => setTimeout(r, 3000));

  console.log("\n🔗 WIRING CONTRACTS...");
  await (await treasury.setLiquidityManager(lmAddr, { gasPrice: gp })).wait();
  console.log("✅ Treasury → LM");
  await (await lm.setTreasury(treasuryAddr, { gasPrice: gp })).wait();
  console.log("✅ LM → Treasury");
  await (await treasury.authorizeSeller(PRESALE_EXISTING, true, { gasPrice: gp })).wait();
  console.log("✅ Presale authorized");
  await (await treasury.authorizeSeller(deployer.address, true, { gasPrice: gp })).wait();
  console.log("✅ Deployer authorized");

  console.log("\n" + "=".repeat(70));
  console.log("📋 MAINNET DEPLOYMENT SUMMARY");
  console.log("=".repeat(70));
  console.log("Token (unchanged):  ", TOKEN_ADDRESS);
  console.log("Presale (unchanged):", PRESALE_EXISTING);
  console.log("Airdrop (unchanged):", AIRDROP_EXISTING);
  console.log("NEW StakingV2:      ", stakingAddr);
  console.log("NEW TreasuryV5:     ", treasuryAddr);
  console.log("NEW LiquidityMgrV2: ", lmAddr);
  console.log("=".repeat(70));

  const deployment = {
    network: "bscMainnet", chainId: 56,
    timestamp: new Date().toISOString(), deployer: deployer.address,
    contracts: {
      token: TOKEN_ADDRESS, presale: PRESALE_EXISTING, airdrop: AIRDROP_EXISTING,
      stakingV2: stakingAddr, treasuryV5: treasuryAddr, liquidityManagerV2: lmAddr,
      venus: VENUS_MAINNET
    }
  };
  fs.mkdirSync("./deployments", { recursive: true });
  fs.writeFileSync(`./deployments/v2-mainnet-${Date.now()}.json`, JSON.stringify(deployment, null, 2));
  fs.writeFileSync("./deployments/latest-v2-mainnet.json", JSON.stringify(deployment, null, 2));
  console.log("\n✅ Saved to ./deployments/latest-v2-mainnet.json\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
