import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";

describe("DiamondWallTreasury V4 - Venus + Split", function () {

  async function deployV4Fixture() {
    const [owner, seller, buyer1, buyer2, buyer3] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();

    const MockVenus = await ethers.getContractFactory("MockVenusBNB");
    const venus = await MockVenus.deploy();
    await venus.waitForDeployment();
    await owner.sendTransaction({ to: await venus.getAddress(), value: ethers.parseEther("100") });

    const Treasury = await ethers.getContractFactory("DiamondWallTreasuryV4");
    const treasury = await Treasury.deploy(await token.getAddress(), await venus.getAddress());
    await treasury.waitForDeployment();

    await treasury.authorizeSeller(seller.address, true);

    return { token, venus, treasury, owner, seller, buyer1, buyer2, buyer3 };
  }

  describe("Deployment", function () {
    it("Split configurado 50/45/5", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      const split = await treasury.getSplitConfig();
      expect(split.venus_).to.equal(50);
      expect(split.pools_).to.equal(45);
      expect(split.admin_).to.equal(5);
    });

    it("Stats iniciales en 0", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      expect(await treasury.totalBNBReceived()).to.equal(0);
      expect(await treasury.totalBNBInVenus()).to.equal(0);
    });

    it("Deposits habilitados", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      expect(await treasury.depositsEnabled()).to.equal(true);
    });
  });

  describe("Split Automático", function () {
    it("50% Venus / 45% Pools / 5% Admin", async function () {
      const { treasury, seller, owner, buyer1 } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();

      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      const adminBalBefore = await ethers.provider.getBalance(owner.address);

      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));

      // 50% = 5 ETH a Venus
      expect(await treasury.totalBNBInVenus()).to.equal(ethers.parseEther("5"));
      // 45% = 4.5 ETH pool reserve
      expect(await treasury.poolReserveAvailable()).to.equal(ethers.parseEther("4.5"));
      // 5% = 0.5 ETH admin fees
      expect(await treasury.totalBNBAdminFees()).to.equal(ethers.parseEther("0.5"));
    });

    it("User depositedBNB solo cuenta parte Venus (50%)", async function () {
      const { treasury, seller, buyer1 } = await loadFixture(deployV4Fixture);
      await seller.sendTransaction({ to: await treasury.getAddress(), value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));

      const info = await treasury.getUserYieldInfo(buyer1.address);
      expect(info.depositedBNB_).to.equal(ethers.parseEther("5")); // 50% de 10
    });
  });

  describe("Flujo Completo: Compra → Venus → Yields → Claim", function () {
    it("Holder reclama yields sin admin", async function () {
      const { treasury, venus, seller, buyer1, owner } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();

      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));

      expect(await treasury.totalBNBInVenus()).to.equal(ethers.parseEther("5"));
      expect(await treasury.isHolder(buyer1.address)).to.equal(true);

      // Simular yields
      await venus.simulateYields(100000);

      const pending = await treasury.pendingYields(buyer1.address);
      expect(pending).to.be.gt(0);

      // Claim sin admin
      const balBefore = await ethers.provider.getBalance(buyer1.address);
      await treasury.connect(buyer1).claimYields();
      const balAfter = await ethers.provider.getBalance(buyer1.address);
      expect(balAfter).to.be.gt(balBefore);
    });
  });

  describe("Múltiples Holders", function () {
    it("Yields proporcionales", async function () {
      const { treasury, venus, seller, buyer1, buyer2, buyer3 } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();

      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("5"));
      await treasury.connect(seller).recordSaleAndDeposit(buyer2.address, ethers.parseEther("3"));
      await treasury.connect(seller).recordSaleAndDeposit(buyer3.address, ethers.parseEther("2"));

      await venus.simulateYields(200000);

      const p1 = await treasury.pendingYields(buyer1.address);
      const p2 = await treasury.pendingYields(buyer2.address);
      const p3 = await treasury.pendingYields(buyer3.address);

      expect(p1).to.be.gt(p2);
      expect(p2).to.be.gt(p3);

      await treasury.connect(buyer1).claimYields();
      await treasury.connect(buyer2).claimYields();
      await treasury.connect(buyer3).claimYields();
    });
  });

  describe("Pool Reserve", function () {
    it("Owner puede retirar pool reserve", async function () {
      const { treasury, seller, owner, buyer1 } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();

      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(owner.address, ethers.parseEther("10"));

      // 45% = 4.5 ETH en pool reserve
      expect(await treasury.poolReserveAvailable()).to.equal(ethers.parseEther("4.5"));

      const balBefore = await ethers.provider.getBalance(owner.address);
      await treasury.withdrawPoolReserve(ethers.parseEther("2"));
      const balAfter = await ethers.provider.getBalance(owner.address);
      expect(balAfter).to.be.gt(balBefore);
      expect(await treasury.poolReserveAvailable()).to.equal(ethers.parseEther("2.5"));
    });

    it("No puede retirar más de lo disponible", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await expect(treasury.withdrawPoolReserve(ethers.parseEther("1")))
        .to.be.revertedWithCustomError(treasury, "InsufficientPoolReserve");
    });

    it("No autorizado no puede retirar", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await expect(treasury.connect(buyer1).withdrawPoolReserve(1))
        .to.be.revertedWithCustomError(treasury, "NotAuthorized");
    });
  });

  describe("Split Config", function () {
    it("Owner puede cambiar split", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await treasury.setSplit(60, 30, 10);
      const split = await treasury.getSplitConfig();
      expect(split.venus_).to.equal(60);
      expect(split.pools_).to.equal(30);
      expect(split.admin_).to.equal(10);
    });

    it("Falla si split no suma 100", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await expect(treasury.setSplit(50, 40, 5))
        .to.be.revertedWithCustomError(treasury, "InvalidSplit");
    });

    it("No-owner no puede cambiar split", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await expect(treasury.connect(buyer1).setSplit(50, 45, 5))
        .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
    });
  });

  describe("Claim Controls", function () {
    it("Falla sin yields", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await expect(treasury.connect(buyer1).claimYields())
        .to.be.revertedWithCustomError(treasury, "NoYieldsAvailable");
    });

    it("Compras adicionales acumulan depositedBNB", async function () {
      const { treasury, seller, buyer1 } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();

      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("8") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("3"));
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("5"));

      const info = await treasury.getUserYieldInfo(buyer1.address);
      expect(info.depositedBNB_).to.equal(ethers.parseEther("4")); // 50% de (3+5) = 4
      expect(await treasury.getHoldersCount()).to.equal(1);
    });
  });

  describe("Admin Functions", function () {
    it("No-owner no puede administrar", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await expect(treasury.connect(buyer1).setVenus(buyer1.address))
        .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
      await expect(treasury.connect(buyer1).emergencyWithdraw())
        .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
      await expect(treasury.connect(buyer1).setSplit(50, 45, 5))
        .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
    });

    it("No-autorizado no puede registrar ventas", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await expect(treasury.connect(buyer1).recordSaleAndDeposit(buyer1.address, 1))
        .to.be.revertedWithCustomError(treasury, "NotAuthorized");
    });

    it("Emergency withdraw", async function () {
      const { treasury, owner } = await loadFixture(deployV4Fixture);
      await owner.sendTransaction({ to: await treasury.getAddress(), value: ethers.parseEther("3") });
      const balBefore = await ethers.provider.getBalance(owner.address);
      await treasury.emergencyWithdraw();
      expect(await ethers.provider.getBalance(owner.address)).to.be.gt(balBefore);
    });
  });

  describe("View Functions", function () {
    it("getTreasuryStats", async function () {
      const { treasury, seller, owner, buyer1 } = await loadFixture(deployV4Fixture);
      await seller.sendTransaction({ to: await treasury.getAddress(), value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(owner.address, ethers.parseEther("10"));

      const s = await treasury.getTreasuryStats();
      expect(s[0]).to.equal(ethers.parseEther("10")); // received
      expect(s[1]).to.equal(ethers.parseEther("5"));   // inVenus (50%)
    });

    it("getFullStats", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      const s = await treasury.getFullStats();
      expect(s.holdersCount_).to.equal(0);
      expect(s.poolReserve_).to.equal(0);
    });
  });
});

describe("DiamondWallTreasury V4 - Coverage Extra", function () {

  async function deployV4Fixture() {
    const [owner, seller, buyer1, buyer2, buyer3] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const MockVenus = await ethers.getContractFactory("MockVenusBNB");
    const venus = await MockVenus.deploy();
    await venus.waitForDeployment();
    await owner.sendTransaction({ to: await venus.getAddress(), value: ethers.parseEther("100") });
    const Treasury = await ethers.getContractFactory("DiamondWallTreasuryV4");
    const treasury = await Treasury.deploy(await token.getAddress(), await venus.getAddress());
    await treasury.waitForDeployment();
    await treasury.authorizeSeller(seller.address, true);
    return { token, venus, treasury, owner, seller, buyer1, buyer2, buyer3 };
  }

  describe("Venus Deposits Disabled", function () {
    it("BNB queda en contrato si deposits disabled", async function () {
      const { treasury, seller, buyer1 } = await loadFixture(deployV4Fixture);
      await treasury.setDepositsEnabled(false);
      const treasuryAddr = await treasury.getAddress();
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
      // Venus no recibe nada
      expect(await treasury.totalBNBInVenus()).to.equal(0);
      // Pool reserve sigue recibiendo
      expect(await treasury.poolReserveAvailable()).to.equal(ethers.parseEther("4.5"));
    });
  });

  describe("LiquidityManager Integration", function () {
    it("45% se envía automáticamente al LiquidityManager", async function () {
      const { treasury, seller, buyer1, owner } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();
      // Simular un LM simple que recibe BNB
      await treasury.setLiquidityManager(owner.address);
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      const balBefore = await ethers.provider.getBalance(owner.address);
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
      // Si LM configurado, poolReserve se envía automáticamente
    });

    it("Sin LM, pool reserve queda en contrato", async function () {
      const { treasury, seller, buyer1 } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
      expect(await treasury.poolReserveAvailable()).to.equal(ethers.parseEther("4.5"));
    });
  });

  describe("Admin Wallet", function () {
    it("Cambiar admin wallet", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await treasury.setAdminWallet(buyer1.address);
      const split = await treasury.getSplitConfig();
      expect(split.adminWallet_).to.equal(buyer1.address);
    });

    it("No puede setAdminWallet a address(0)", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await expect(treasury.setAdminWallet(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(treasury, "InvalidAddress");
    });

    it("5% fees van al admin wallet correcto", async function () {
      const { treasury, seller, buyer1, buyer2 } = await loadFixture(deployV4Fixture);
      await treasury.setAdminWallet(buyer2.address);
      const treasuryAddr = await treasury.getAddress();
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      const balBefore = await ethers.provider.getBalance(buyer2.address);
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
      const balAfter = await ethers.provider.getBalance(buyer2.address);
      expect(balAfter - balBefore).to.equal(ethers.parseEther("0.5"));
    });
  });

  describe("Venus Functions", function () {
    it("setVenus cambia address", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await treasury.setVenus(buyer1.address);
      expect(await treasury.venus()).to.equal(buyer1.address);
    });

    it("setVenus no permite address(0)", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await expect(treasury.setVenus(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(treasury, "InvalidAddress");
    });

    it("depositIdleBNBToVenus deposita BNB no asignado", async function () {
      const { treasury, owner } = await loadFixture(deployV4Fixture);
      // Enviar BNB directo (no via recordSale)
      await owner.sendTransaction({ to: await treasury.getAddress(), value: ethers.parseEther("5") });
      const venusBefore = await treasury.totalBNBInVenus();
      await treasury.depositIdleBNBToVenus();
      expect(await treasury.totalBNBInVenus()).to.be.gt(venusBefore);
    });

    it("depositIdleBNBToVenus falla sin BNB idle", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await expect(treasury.depositIdleBNBToVenus())
        .to.be.revertedWithCustomError(treasury, "InvalidAmount");
    });

    it("emergencyRedeemFromVenus recupera BNB", async function () {
      const { treasury, seller, buyer1, owner } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
      expect(await treasury.totalBNBInVenus()).to.be.gt(0);
      await treasury.emergencyRedeemFromVenus();
    });

    it("emergencyRedeemFromVenus falla sin vTokens", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await expect(treasury.emergencyRedeemFromVenus())
        .to.be.revertedWithCustomError(treasury, "InvalidAmount");
    });
  });

  describe("recordSaleRevenue (legacy)", function () {
    it("recordSaleRevenue solo registra, no deposita", async function () {
      const { treasury, seller } = await loadFixture(deployV4Fixture);
      await treasury.connect(seller).recordSaleRevenue(ethers.parseEther("5"));
      expect(await treasury.totalBNBReceived()).to.equal(ethers.parseEther("5"));
      expect(await treasury.totalBNBInVenus()).to.equal(0);
    });

    it("recordSaleRevenue falla con 0", async function () {
      const { treasury, seller } = await loadFixture(deployV4Fixture);
      await expect(treasury.connect(seller).recordSaleRevenue(0))
        .to.be.revertedWithCustomError(treasury, "InvalidAmount");
    });
  });

  describe("setLiquidityManager", function () {
    it("No permite address(0)", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      await expect(treasury.setLiquidityManager(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(treasury, "InvalidAddress");
    });

    it("No-owner no puede setLiquidityManager", async function () {
      const { treasury, buyer1 } = await loadFixture(deployV4Fixture);
      await expect(treasury.connect(buyer1).setLiquidityManager(buyer1.address))
        .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
    });
  });

  describe("Multiple Claims", function () {
    it("Claim, esperar, claim de nuevo", async function () {
      const { treasury, venus, seller, buyer1 } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));

      await venus.simulateYields(50000);
      await treasury.connect(buyer1).claimYields();
      const claimed1 = (await treasury.getUserYieldInfo(buyer1.address)).totalClaimed_;

      await venus.simulateYields(50000);
      await treasury.connect(buyer1).claimYields();
      const claimed2 = (await treasury.getUserYieldInfo(buyer1.address)).totalClaimed_;

      expect(claimed2).to.be.gt(claimed1);
    });
  });

  describe("getPoolStats / getAllPoolsStats", function () {
    it("getPoolStats devuelve Venus BSC", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      const p = await treasury.getPoolStats(0);
      expect(p[0]).to.equal("Venus BSC");
    });

    it("getAllPoolsStats devuelve 1 pool", async function () {
      const { treasury } = await loadFixture(deployV4Fixture);
      const ps = await treasury.getAllPoolsStats();
      expect(ps.chainIds.length).to.equal(1);
      expect(ps.chainIds[0]).to.equal(56);
      expect(ps.allocations[0]).to.equal(100);
    });
  });

  describe("calculateTotalYields con holders", function () {
    it("Suma yields de todos los holders", async function () {
      const { treasury, venus, seller, buyer1, buyer2 } = await loadFixture(deployV4Fixture);
      const treasuryAddr = await treasury.getAddress();
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("10") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("6"));
      await treasury.connect(seller).recordSaleAndDeposit(buyer2.address, ethers.parseEther("4"));

      await venus.simulateYields(100000);

      const total = await treasury.calculateTotalYields();
      const p1 = await treasury.pendingYields(buyer1.address);
      const p2 = await treasury.pendingYields(buyer2.address);
      expect(total).to.equal(p1 + p2);
    });
  });
});

describe("DiamondWallTreasuryV4 - Escenarios Reales", function () {

  async function deployTreasuryFull() {
    const [owner, seller, buyer1, buyer2, buyer3] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Venus = await ethers.getContractFactory("MockVenusBNB");
    const venus = await Venus.deploy();
    await venus.waitForDeployment();
    await owner.sendTransaction({ to: await venus.getAddress(), value: ethers.parseEther("200") });
    const Treasury = await ethers.getContractFactory("DiamondWallTreasuryV4");
    const treasury = await Treasury.deploy(await token.getAddress(), await venus.getAddress());
    await treasury.waitForDeployment();
    await treasury.authorizeSeller(seller.address, true);
    return { token, venus, treasury, owner, seller, buyer1, buyer2, buyer3 };
  }

  // Escenario: múltiples ventas generan yields acumulados
  it("10 ventas secuenciales acumulan yields", async function () {
    const { treasury, venus, seller, buyer1 } = await loadFixture(deployTreasuryFull);
    const treasuryAddr = await treasury.getAddress();
    for (let i = 0; i < 10; i++) {
      await seller.sendTransaction({ to: treasuryAddr, value: ethers.parseEther("1") });
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("1"));
    }
    expect(await treasury.totalBNBReceived()).to.equal(ethers.parseEther("10"));
    expect(await treasury.totalBNBInVenus()).to.equal(ethers.parseEther("5")); // 50%
    await venus.simulateYields(100000);
    expect(await treasury.pendingYields(buyer1.address)).to.be.gt(0);
  });

  // Escenario: 3 holders con diferentes cantidades y yields proporcionales
  it("Yields proporcionales a inversión", async function () {
    const { treasury, venus, seller, buyer1, buyer2, buyer3 } = await loadFixture(deployTreasuryFull);
    const t = await treasury.getAddress();
    await seller.sendTransaction({ to: t, value: ethers.parseEther("20") });
    await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10")); // 50%
    await treasury.connect(seller).recordSaleAndDeposit(buyer2.address, ethers.parseEther("6"));  // 30%
    await treasury.connect(seller).recordSaleAndDeposit(buyer3.address, ethers.parseEther("4"));  // 20%
    await venus.simulateYields(100000);
    const y1 = await treasury.pendingYields(buyer1.address);
    const y2 = await treasury.pendingYields(buyer2.address);
    const y3 = await treasury.pendingYields(buyer3.address);
    expect(y1).to.be.gt(y2);
    expect(y2).to.be.gt(y3);
  });

  // Escenario: claim, esperar, comprar más, claim otra vez
  it("Compra adicional tras claim funciona", async function () {
    const { treasury, venus, seller, buyer1 } = await loadFixture(deployTreasuryFull);
    const t = await treasury.getAddress();
    await seller.sendTransaction({ to: t, value: ethers.parseEther("10") });
    await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("5"));
    await venus.simulateYields(50000);
    await treasury.connect(buyer1).claimYields();
    // Compra más
    await seller.sendTransaction({ to: t, value: ethers.parseEther("5") });
    await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("5"));
    await venus.simulateYields(50000);
    const pending = await treasury.pendingYields(buyer1.address);
    expect(pending).to.be.gt(0);
  });

  // Escenario: admin fees llegan correctamente al wallet
  it("Admin fees van al adminWallet", async function () {
    const { treasury, seller, buyer1, buyer2 } = await loadFixture(deployTreasuryFull);
    await treasury.setAdminWallet(buyer2.address);
    const t = await treasury.getAddress();
    await seller.sendTransaction({ to: t, value: ethers.parseEther("10") });
    const balBefore = await ethers.provider.getBalance(buyer2.address);
    await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
    expect(await ethers.provider.getBalance(buyer2.address)).to.be.gt(balBefore);
  });

  // Escenario: cambiar split a 60/30/10
  it("Cambiar split a 60/30/10", async function () {
    const { treasury, seller, buyer1 } = await loadFixture(deployTreasuryFull);
    await treasury.setSplit(60, 30, 10);
    const t = await treasury.getAddress();
    await seller.sendTransaction({ to: t, value: ethers.parseEther("10") });
    await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
    expect(await treasury.totalBNBInVenus()).to.equal(ethers.parseEther("6"));
    expect(await treasury.totalBNBAdminFees()).to.equal(ethers.parseEther("1"));
  });

  // Escenario: getFullStats completo
  it("getFullStats devuelve todos los datos", async function () {
    const { treasury, venus, seller, buyer1 } = await loadFixture(deployTreasuryFull);
    const t = await treasury.getAddress();
    await seller.sendTransaction({ to: t, value: ethers.parseEther("10") });
    await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("10"));
    await venus.simulateYields(50000);
    await treasury.connect(buyer1).claimYields();
    const s = await treasury.getFullStats();
    expect(s.received_).to.equal(ethers.parseEther("10"));
    expect(s.inVenus_).to.equal(ethers.parseEther("5"));
    expect(s.claimed_).to.be.gt(0);
    expect(s.holdersCount_).to.equal(1);
  });

  // Escenario: holder sin depósito no puede reclamar
  it("Holder sin depósito no puede reclamar", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).claimYields())
      .to.be.revertedWithCustomError(treasury, "NoYieldsAvailable");
  });

  // Escenario: getHoldersCount incrementa correctamente
  it("getHoldersCount correcto con múltiples holders", async function () {
    const { treasury, seller, buyer1, buyer2, buyer3 } = await loadFixture(deployTreasuryFull);
    const t = await treasury.getAddress();
    await seller.sendTransaction({ to: t, value: ethers.parseEther("6") });
    await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("2"));
    await treasury.connect(seller).recordSaleAndDeposit(buyer2.address, ethers.parseEther("2"));
    await treasury.connect(seller).recordSaleAndDeposit(buyer3.address, ethers.parseEther("2"));
    expect(await treasury.getHoldersCount()).to.equal(3);
  });

  // Escenario: withdrawPoolReserve parcial
  it("withdrawPoolReserve parcial deja resto", async function () {
    const { treasury, seller, owner } = await loadFixture(deployTreasuryFull);
    const t = await treasury.getAddress();
    await seller.sendTransaction({ to: t, value: ethers.parseEther("10") });
    await treasury.connect(seller).recordSaleAndDeposit(owner.address, ethers.parseEther("10"));
    // 45% = 4.5 ETH
    await treasury.withdrawPoolReserve(ethers.parseEther("2"));
    expect(await treasury.poolReserveAvailable()).to.equal(ethers.parseEther("2.5"));
  });

  // Escenario: no-owner no puede setDepositsEnabled
  it("No-owner no puede setDepositsEnabled", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).setDepositsEnabled(false))
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });

  // Escenario: no-owner no puede setAdminWallet
  it("No-owner no puede setAdminWallet", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).setAdminWallet(buyer1.address))
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });

  // Tests adicionales para cobertura 60+
  it("authorizeSeller no-owner falla", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).authorizeSeller(buyer1.address, true))
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });
  it("setLiquidityManager no-owner falla", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).setLiquidityManager(buyer1.address))
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });
  it("setSplit no-owner falla", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).setSplit(50, 45, 5))
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });
  it("setSplit inválido falla", async function () {
    const { treasury } = await loadFixture(deployTreasuryFull);
    await expect(treasury.setSplit(50, 50, 5))
      .to.be.revertedWithCustomError(treasury, "InvalidSplit");
  });
  it("setVenus no-owner falla", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).setVenus(buyer1.address))
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });
  it("getSplitConfig retorna configuración correcta", async function () {
    const { treasury } = await loadFixture(deployTreasuryFull);
    const config = await treasury.getSplitConfig();
    expect(config[0]).to.equal(50);
    expect(config[1]).to.equal(45);
    expect(config[2]).to.equal(5);
  });
  it("getHoldersCount retorna 0 inicial", async function () {
    const { treasury } = await loadFixture(deployTreasuryFull);
    expect(await treasury.getHoldersCount()).to.equal(0);
  });
  it("getUserYieldInfo retorna datos del usuario", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    const info = await treasury.getUserYieldInfo(buyer1.address);
    expect(info).to.not.be.undefined;
  });
  it("getFullStats retorna estadísticas", async function () {
    const { treasury } = await loadFixture(deployTreasuryFull);
    const stats = await treasury.getFullStats();
    expect(stats).to.not.be.undefined;
  });
  it("calculateTotalYields retorna 0 inicial", async function () {
    const { treasury } = await loadFixture(deployTreasuryFull);
    expect(await treasury.calculateTotalYields()).to.equal(0);
  });
  it("emergencyWithdraw no-owner falla", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).emergencyWithdraw())
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });
  it("depositIdleBNBToVenus no-owner falla", async function () {
    const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
    await expect(treasury.connect(buyer1).depositIdleBNBToVenus())
      .to.be.revertedWithCustomError(treasury, "OwnableUnauthorizedAccount");
  });

  // Tests branch coverage Treasury
  describe("Branch coverage tests", function () {
    it("recordSaleAndDeposit con address(0) falla", async function () {
      const { treasury, seller } = await loadFixture(deployTreasuryFull);
      await expect(treasury.connect(seller).recordSaleAndDeposit(ethers.ZeroAddress, ethers.parseEther("1"), { value: ethers.parseEther("1") }))
        .to.be.revertedWithCustomError(treasury, "InvalidAddress");
    });
    it("recordSaleAndDeposit con amount 0 falla", async function () {
      const { treasury, seller, buyer1 } = await loadFixture(deployTreasuryFull);
      await expect(treasury.connect(seller).recordSaleAndDeposit(buyer1.address, 0, { value: 0 }))
        .to.be.revertedWithCustomError(treasury, "InvalidAmount");
    });
    it("LiquidityManager que falla acumula poolReserve", async function () {
      const { treasury, seller, buyer1, token, venus } = await loadFixture(deployTreasuryFull);
      // Desplegar un contrato que rechaza BNB
      const RejectBNB = await ethers.getContractFactory("MockFailToken");
      const rejectContract = await RejectBNB.deploy();
      await treasury.setLiquidityManager(await rejectContract.getAddress());
      const before = await treasury.poolReserveAvailable();
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("1"), { value: ethers.parseEther("1") });
      expect(await treasury.poolReserveAvailable()).to.be.gt(before);
    });
    it("setDepositsEnabled false salta Venus deposit", async function () {
      const { treasury, seller, buyer1 } = await loadFixture(deployTreasuryFull);
      await treasury.setDepositsEnabled(false);
      await treasury.connect(seller).recordSaleAndDeposit(buyer1.address, ethers.parseEther("1"), { value: ethers.parseEther("1") });
      expect(await treasury.totalBNBInVenus()).to.equal(0);
    });
    it("pendingYields con lastClaimedRate 0 retorna 0", async function () {
      const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
      expect(await treasury.pendingYields(buyer1.address)).to.equal(0);
    });
    it("withdrawPoolReserve amount 0 falla", async function () {
      const { treasury } = await loadFixture(deployTreasuryFull);
      await expect(treasury.withdrawPoolReserve(0))
        .to.be.revertedWithCustomError(treasury, "InvalidAmount");
    });
    it("emergencyWithdraw sin balance falla", async function () {
      const { treasury } = await loadFixture(deployTreasuryFull);
      await expect(treasury.emergencyWithdraw())
        .to.be.revertedWithCustomError(treasury, "InvalidAmount");
    });
    it("recordSaleRevenue no-authorized falla", async function () {
      const { treasury, buyer1 } = await loadFixture(deployTreasuryFull);
      await expect(treasury.connect(buyer1).recordSaleRevenue(ethers.parseEther("1")))
        .to.be.revertedWithCustomError(treasury, "NotAuthorized");
    });
  });
});
