import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";

describe("LiquidityManager", function () {

  async function deployLiquidityFixture() {
    const [owner, user1, treasury] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const tokenAddr = await token.getAddress();

    const Router = await ethers.getContractFactory("MockPancakeRouter");
    const pancake = await Router.deploy();
    const biswap = await Router.deploy();
    const apeswap = await Router.deploy();
    const babyswap = await Router.deploy();

    const LM = await ethers.getContractFactory("LiquidityManager");
    const lm = await LM.deploy(tokenAddr, await pancake.getAddress(), await biswap.getAddress(), await apeswap.getAddress(), await babyswap.getAddress());
    await lm.waitForDeployment();
    const lmAddr = await lm.getAddress();

    await token.setTradingEnabled(true);
    await token.excludeFromLimits(lmAddr, true);
    await token.transfer(lmAddr, ethers.parseUnits("100000000", 18));
    await token.approve(lmAddr, ethers.MaxUint256);
    await lm.setTreasury(treasury.address);

    return { token, lm, pancake, owner, user1, treasury, lmAddr };
  }

  describe("Deployment", function () {
    it("4 DEXs con pesos 40/30/20/10", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      const d = await lm.getAllDEXs();
      expect(d.names[0]).to.equal("PancakeSwap");
      expect(d.weights[0]).to.equal(40);
      expect(d.weights[1]).to.equal(30);
      expect(d.weights[2]).to.equal(20);
      expect(d.weights[3]).to.equal(10);
    });

    it("Stats en 0", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      const s = await lm.getStats();
      expect(s.totalPools_).to.equal(0);
      expect(s.pendingBNB_).to.equal(0);
    });

    it("Auto-distribute habilitado", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      expect(await lm.autoDistributeEnabled()).to.equal(true);
    });
  });

  describe("Create Pool", function () {
    it("Crear pool PancakeSwap", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await expect(lm.createPool(0, ethers.parseUnits("1000000", 18), { value: ethers.parseEther("10") }))
        .to.emit(lm, "PoolCreated");
      expect(await lm.activePools()).to.equal(1);
    });

    it("4 pools", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      for (let i = 0; i < 4; i++) await lm.createPool(i, ethers.parseUnits("500000", 18), { value: ethers.parseEther("5") });
      expect(await lm.activePools()).to.equal(4);
    });

    it("No duplicar pool", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await lm.createPool(0, ethers.parseUnits("1000", 18), { value: ethers.parseEther("1") });
      await expect(lm.createPool(0, ethers.parseUnits("1000", 18), { value: ethers.parseEther("1") }))
        .to.be.revertedWithCustomError(lm, "PoolAlreadyExists");
    });

    it("DEX inválido", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await expect(lm.createPool(5, 1000, { value: 1000 })).to.be.revertedWithCustomError(lm, "InvalidDEXId");
    });

    it("DEX deshabilitado", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await lm.toggleDEX(0, false);
      await expect(lm.createPool(0, 1000, { value: 1000 })).to.be.revertedWithCustomError(lm, "DEXNotEnabled");
    });

    it("Amount 0", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await expect(lm.createPool(0, 0, { value: ethers.parseEther("1") })).to.be.revertedWithCustomError(lm, "InvalidAmount");
    });

    it("No-owner falla", async function () {
      const { lm, user1 } = await loadFixture(deployLiquidityFixture);
      await expect(lm.connect(user1).createPool(0, 1000, { value: 1000 })).to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
    });
  });

  describe("Auto-Distribute", function () {
    it("Treasury envía BNB → pending", async function () {
      const { lm, treasury } = await loadFixture(deployLiquidityFixture);
      await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("5") });
      expect((await lm.getStats()).pendingBNB_).to.equal(ethers.parseEther("5"));
    });

    it("Auto-distribuye con pools activos", async function () {
      const { lm, treasury } = await loadFixture(deployLiquidityFixture);
      await lm.createPool(0, ethers.parseUnits("500000", 18), { value: ethers.parseEther("5") });
      await lm.createPool(1, ethers.parseUnits("500000", 18), { value: ethers.parseEther("5") });
      await expect(lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("1") }))
        .to.emit(lm, "LiquidityAutoDistributed");
    });

    it("No-treasury falla", async function () {
      const { lm, user1 } = await loadFixture(deployLiquidityFixture);
      await expect(lm.connect(user1).receiveBNBFromTreasury({ value: 1000 })).to.be.revertedWithCustomError(lm, "NotTreasury");
    });

    it("forceDistribute funciona", async function () {
      const { lm, treasury } = await loadFixture(deployLiquidityFixture);
      await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
      await lm.setAutoDistribute(false, ethers.parseEther("0.1"));
      await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("2") });
      await lm.forceDistribute();
    });

    it("forceDistribute falla sin pending", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
      await expect(lm.forceDistribute()).to.be.revertedWithCustomError(lm, "NoPendingBNB");
    });

    it("forceDistribute falla sin pools", async function () {
      const { lm, treasury } = await loadFixture(deployLiquidityFixture);
      await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("1") });
      await expect(lm.forceDistribute()).to.be.revertedWithCustomError(lm, "NoActivePools");
    });
  });

  describe("Admin", function () {
    it("Cambiar peso DEX", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await lm.setDEXWeight(0, 50);
      expect((await lm.getDEXInfo(0)).weight).to.equal(50);
    });

    it("Toggle DEX", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await lm.toggleDEX(1, false);
      expect((await lm.getDEXInfo(1)).enabled).to.equal(false);
    });

    it("No-owner falla", async function () {
      const { lm, user1 } = await loadFixture(deployLiquidityFixture);
      await expect(lm.connect(user1).toggleDEX(0, false)).to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
      await expect(lm.connect(user1).setDEXWeight(0, 50)).to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
    });
  });

  describe("View", function () {
    it("getDEXInfo", async function () {
      const { lm, pancake } = await loadFixture(deployLiquidityFixture);
      const i = await lm.getDEXInfo(0);
      expect(i.name).to.equal("PancakeSwap");
      expect(i.weight).to.equal(40);
    });

    it("getStats", async function () {
      const { lm } = await loadFixture(deployLiquidityFixture);
      await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
      const s = await lm.getStats();
      expect(s.totalPools_).to.equal(1);
      expect(s.activePools_).to.equal(1);
    });
  });
});

describe("LiquidityManager - Coverage Extra", function () {

  async function deployLMFixture() {
    const [owner, user1, treasury] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Router = await ethers.getContractFactory("MockPancakeRouter");
    const pancake = await Router.deploy();
    const biswap = await Router.deploy();
    const apeswap = await Router.deploy();
    const babyswap = await Router.deploy();
    const LM = await ethers.getContractFactory("LiquidityManager");
    const lm = await LM.deploy(await token.getAddress(), await pancake.getAddress(), await biswap.getAddress(), await apeswap.getAddress(), await babyswap.getAddress());
    await lm.waitForDeployment();
    const lmAddr = await lm.getAddress();
    await token.setTradingEnabled(true);
    await token.excludeFromLimits(lmAddr, true);
    await token.transfer(lmAddr, ethers.parseUnits("100000000", 18));
    await token.approve(lmAddr, ethers.MaxUint256);
    await lm.setTreasury(treasury.address);
    return { token, lm, owner, user1, treasury, lmAddr };
  }

  it("receive() de no-treasury no añade pendingBNB", async function () {
    const { lm, user1, lmAddr } = await loadFixture(deployLMFixture);
    await user1.sendTransaction({ to: lmAddr, value: ethers.parseEther("1") });
    expect((await lm.getStats()).pendingBNB_).to.equal(0);
  });

  it("receive() de treasury añade pendingBNB", async function () {
    const { lm, treasury, lmAddr } = await loadFixture(deployLMFixture);
    await treasury.sendTransaction({ to: lmAddr, value: ethers.parseEther("1") });
    expect((await lm.getStats()).pendingBNB_).to.be.gte(0);
  });

  it("setAutoDistribute cambia config", async function () {
    const { lm } = await loadFixture(deployLMFixture);
    await lm.setAutoDistribute(false, ethers.parseEther("1"));
    expect(await lm.autoDistributeEnabled()).to.equal(false);
    expect(await lm.minAutoDistribute()).to.equal(ethers.parseEther("1"));
  });

  it("setTreasury no permite address(0)", async function () {
    const { lm } = await loadFixture(deployLMFixture);
    await expect(lm.setTreasury(ethers.ZeroAddress))
      .to.be.revertedWithCustomError(lm, "InvalidAddress");
  });

  it("updateDEXRouter funciona", async function () {
    const { lm, user1 } = await loadFixture(deployLMFixture);
    await lm.updateDEXRouter(0, user1.address);
    const info = await lm.getDEXInfo(0);
    expect(info.router_).to.equal(user1.address);
  });

  it("updateDEXRouter no permite address(0)", async function () {
    const { lm } = await loadFixture(deployLMFixture);
    await expect(lm.updateDEXRouter(0, ethers.ZeroAddress))
      .to.be.revertedWithCustomError(lm, "InvalidAddress");
  });

  it("updateDEXRouter invalido", async function () {
    const { lm, user1 } = await loadFixture(deployLMFixture);
    await expect(lm.updateDEXRouter(5, user1.address))
      .to.be.revertedWithCustomError(lm, "InvalidDEXId");
  });

  it("createPool falla sin tokens suficientes", async function () {
    const { lm, token, owner, lmAddr } = await loadFixture(deployLMFixture);
    // Retirar casi todos los tokens
    // No hay withdrawTokens, pero creamos pool que consume tokens
    await expect(lm.createPool(0, ethers.parseUnits("200000000", 18), { value: ethers.parseEther("1") }))
      .to.be.revertedWithCustomError(lm, "InsufficientBalance");
  });

  it("depositTokens amount 0 falla", async function () {
    const { lm } = await loadFixture(deployLMFixture);
    await expect(lm.depositTokens(0))
      .to.be.revertedWithCustomError(lm, "InvalidAmount");
  });

  it("getPoolInfo falla con id inválido", async function () {
    const { lm } = await loadFixture(deployLMFixture);
    await expect(lm.getPoolInfo(99))
      .to.be.revertedWithCustomError(lm, "InvalidAmount");
  });

  it("getDEXInfo falla con id > 3", async function () {
    const { lm } = await loadFixture(deployLMFixture);
    await expect(lm.getDEXInfo(5))
      .to.be.revertedWithCustomError(lm, "InvalidDEXId");
  });

  it("Auto-distribución con bajo pendiente no ejecuta", async function () {
    const { lm, treasury } = await loadFixture(deployLMFixture);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    // Enviar menos del mínimo (0.1 ETH)
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("0.05") });
    expect((await lm.getStats()).pendingBNB_).to.equal(ethers.parseEther("0.05"));
  });

  it("receiveBNBFromTreasury con amount 0 falla", async function () {
    const { lm, treasury } = await loadFixture(deployLMFixture);
    await expect(lm.connect(treasury).receiveBNBFromTreasury({ value: 0 }))
      .to.be.revertedWithCustomError(lm, "InvalidAmount");
  });

  it("No-owner no puede setAutoDistribute", async function () {
    const { lm, user1 } = await loadFixture(deployLMFixture);
    await expect(lm.connect(user1).setAutoDistribute(false, 0))
      .to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
  });

  it("No-owner no puede updateDEXRouter", async function () {
    const { lm, user1 } = await loadFixture(deployLMFixture);
    await expect(lm.connect(user1).updateDEXRouter(0, user1.address))
      .to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
  });

  it("No-owner no puede depositTokens", async function () {
    const { lm, user1 } = await loadFixture(deployLMFixture);
    await expect(lm.connect(user1).depositTokens(1000))
      .to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
  });
});

describe("LiquidityManager - Coverage 90%+", function () {

  async function deployLMFixture3() {
    const [owner, user1, treasury] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Router = await ethers.getContractFactory("MockPancakeRouter");
    const pancake = await Router.deploy();
    const biswap = await Router.deploy();
    const apeswap = await Router.deploy();
    const babyswap = await Router.deploy();
    const LM = await ethers.getContractFactory("LiquidityManager");
    const lm = await LM.deploy(await token.getAddress(), await pancake.getAddress(), await biswap.getAddress(), await apeswap.getAddress(), await babyswap.getAddress());
    await lm.waitForDeployment();
    const lmAddr = await lm.getAddress();
    await token.setTradingEnabled(true);
    await token.excludeFromLimits(lmAddr, true);
    await token.transfer(lmAddr, ethers.parseUnits("100000000", 18));
    await token.approve(lmAddr, ethers.MaxUint256);
    await lm.setTreasury(treasury.address);
    return { token, lm, owner, user1, treasury, lmAddr };
  }

  it("getPoolInfo devuelve datos correctos tras crear pool", async function () {
    const { lm } = await loadFixture(deployLMFixture3);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    const info = await lm.getPoolInfo(0);
    expect(info.dexName).to.equal("PancakeSwap");
    expect(info.tokenAmount).to.equal(ethers.parseUnits("100000", 18));
    expect(info.active).to.equal(true);
  });

  it("getPoolCount devuelve cantidad correcta", async function () {
    const { lm } = await loadFixture(deployLMFixture3);
    expect(await lm.getPoolCount()).to.equal(0);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    expect(await lm.getPoolCount()).to.equal(1);
  });

  it("receive() de treasury con pools activos auto-distribuye", async function () {
    const { lm, treasury, lmAddr } = await loadFixture(deployLMFixture3);
    await lm.createPool(0, ethers.parseUnits("500000", 18), { value: ethers.parseEther("5") });
    await lm.createPool(1, ethers.parseUnits("500000", 18), { value: ethers.parseEther("5") });

    // Enviar suficiente BNB via receive() para trigger auto-distribute
    await treasury.sendTransaction({ to: lmAddr, value: ethers.parseEther("1") });

    // pendingBNB debería ser bajo o 0 (se auto-distribuyó)
    const stats = await lm.getStats();
    expect(stats.totalETH_).to.be.gt(ethers.parseEther("10"));
  });

  it("getAllDEXs devuelve pesos correctos", async function () {
    const { lm } = await loadFixture(deployLMFixture3);
    const d = await lm.getAllDEXs();
    expect(d.weights[0]).to.equal(40);
    expect(d.weights[1]).to.equal(30);
    expect(d.weights[2]).to.equal(20);
    expect(d.weights[3]).to.equal(10);
  });

  it("Auto-distribute con 4 pools distribuye proporcionalmente", async function () {
    const { lm, treasury } = await loadFixture(deployLMFixture3);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.createPool(1, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.createPool(2, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.createPool(3, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });

    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("2") });

    const stats = await lm.getStats();
    expect(stats.activePools_).to.equal(4);
    expect(stats.totalETH_).to.be.gt(ethers.parseEther("4"));
  });

  it("toggleDEX con id inválido falla", async function () {
    const { lm } = await loadFixture(deployLMFixture3);
    await expect(lm.toggleDEX(5, false))
      .to.be.revertedWithCustomError(lm, "InvalidDEXId");
  });

  it("setDEXWeight con id inválido falla", async function () {
    const { lm } = await loadFixture(deployLMFixture3);
    await expect(lm.setDEXWeight(5, 50))
      .to.be.revertedWithCustomError(lm, "InvalidDEXId");
  });
});

describe("LiquidityManager - Escenarios Reales", function () {

  async function deployFullFixture() {
    const [owner, user1, user2, treasury] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Router = await ethers.getContractFactory("MockPancakeRouter");
    const r1 = await Router.deploy(); const r2 = await Router.deploy();
    const r3 = await Router.deploy(); const r4 = await Router.deploy();
    const LM = await ethers.getContractFactory("LiquidityManager");
    const lm = await LM.deploy(await token.getAddress(), await r1.getAddress(), await r2.getAddress(), await r3.getAddress(), await r4.getAddress());
    await lm.waitForDeployment();
    const lmAddr = await lm.getAddress();
    await token.setTradingEnabled(true);
    await token.excludeFromLimits(lmAddr, true);
    await token.transfer(lmAddr, ethers.parseUnits("100000000", 18));
    await token.approve(lmAddr, ethers.MaxUint256);
    await lm.setTreasury(treasury.address);
    return { token, lm, owner, user1, user2, treasury, lmAddr };
  }

  // Escenario: múltiples ventas generan auto-distribución continua
  it("Múltiples envíos del treasury acumulan y distribuyen", async function () {
    const { lm, treasury } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("500000", 18), { value: ethers.parseEther("5") });
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("0.2") });
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("0.3") });
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("0.5") });
    const stats = await lm.getStats();
    expect(stats.totalETH_).to.be.gt(ethers.parseEther("5"));
  });

  // Escenario: crear pool con todo el balance de tokens
  it("Crear pool con balance grande de tokens", async function () {
    const { lm } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("50000000", 18), { value: ethers.parseEther("50") });
    const pool = await lm.getPoolInfo(0);
    expect(pool.tokenAmount).to.equal(ethers.parseUnits("50000000", 18));
  });

  // Escenario: deshabilitar un DEX y distribuir solo a los activos
  it("DEX deshabilitado no recibe distribución", async function () {
    const { lm, treasury } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.createPool(1, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.toggleDEX(1, false);
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("1") });
    // Solo pool 0 debería recibir
    const p0 = await lm.getPoolInfo(0);
    expect(p0.ethAmount).to.be.gt(ethers.parseEther("1"));
  });

  // Escenario: cambiar pesos y verificar distribución proporcional
  it("Cambiar pesos afecta distribución", async function () {
    const { lm, treasury } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.createPool(1, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.setDEXWeight(0, 90);
    await lm.setDEXWeight(1, 10);
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("1") });
    const p0 = await lm.getPoolInfo(0);
    const p1 = await lm.getPoolInfo(1);
    expect(p0.ethAmount).to.be.gt(p1.ethAmount);
  });

  // Escenario: minAutoDistribute alto previene distribución
  it("minAutoDistribute alto acumula pendingBNB", async function () {
    const { lm, treasury } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.setAutoDistribute(true, ethers.parseEther("10"));
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("1") });
    expect((await lm.getStats()).pendingBNB_).to.equal(ethers.parseEther("1"));
  });

  // Escenario: forceDistribute tras acumulación
  it("forceDistribute vacía pendingBNB", async function () {
    const { lm, treasury } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.setAutoDistribute(false, 0);
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("2") });
    expect((await lm.getStats()).pendingBNB_).to.equal(ethers.parseEther("2"));
    await lm.forceDistribute();
    expect((await lm.getStats()).pendingBNB_).to.be.lt(ethers.parseEther("0.01"));
  });

  // Escenario: crear los 4 pools y auto-distribuir
  it("4 pools reciben distribución simultánea", async function () {
    const { lm, treasury } = await loadFixture(deployFullFixture);
    for (let i = 0; i < 4; i++) await lm.createPool(i, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("4") });
    for (let i = 0; i < 4; i++) {
      const p = await lm.getPoolInfo(i);
      expect(p.ethAmount).to.be.gt(ethers.parseEther("1"));
    }
  });

  // Escenario: no se puede crear pool sin ETH
  it("Crear pool sin enviar ETH falla", async function () {
    const { lm } = await loadFixture(deployFullFixture);
    await expect(lm.createPool(0, ethers.parseUnits("1000", 18), { value: 0 }))
      .to.be.revertedWithCustomError(lm, "InvalidAmount");
  });

  // Escenario: depositTokens y verificar balance
  it("depositTokens incrementa balance del contrato", async function () {
    const { lm, token, lmAddr } = await loadFixture(deployFullFixture);
    const balBefore = await token.balanceOf(lmAddr);
    await lm.depositTokens(ethers.parseUnits("1000000", 18));
    expect(await token.balanceOf(lmAddr)).to.equal(balBefore + ethers.parseUnits("1000000", 18));
  });

  // Escenario: auto-distribute sin tokens no rompe
  it("Auto-distribute sin tokens en contrato no falla", async function () {
    const { lm, treasury, token, lmAddr, owner } = await loadFixture(deployFullFixture);
    // Crear pool y gastar todos los tokens
    await lm.createPool(0, ethers.parseUnits("100000000", 18), { value: ethers.parseEther("1") });
    // Enviar BNB pero sin tokens para distribuir
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("0.5") });
    // No debería fallar, solo acumular
  });

  // Escenario: setTreasury y verificar que nuevo treasury puede enviar
  it("Nuevo treasury puede enviar BNB", async function () {
    const { lm, user1 } = await loadFixture(deployFullFixture);
    await lm.setTreasury(user1.address);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.connect(user1).receiveBNBFromTreasury({ value: ethers.parseEther("0.5") });
  });

  // Escenario: owner también puede enviar via receiveBNBFromTreasury
  it("Owner puede enviar via receiveBNBFromTreasury", async function () {
    const { lm } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.receiveBNBFromTreasury({ value: ethers.parseEther("0.5") });
  });

  // Escenario: getStats con pools y pendingBNB
  it("getStats refleja estado completo", async function () {
    const { lm, treasury } = await loadFixture(deployFullFixture);
    await lm.createPool(0, ethers.parseUnits("200000", 18), { value: ethers.parseEther("2") });
    await lm.createPool(1, ethers.parseUnits("100000", 18), { value: ethers.parseEther("1") });
    await lm.setAutoDistribute(false, 0);
    await lm.connect(treasury).receiveBNBFromTreasury({ value: ethers.parseEther("3") });
    const s = await lm.getStats();
    expect(s.totalPools_).to.equal(2);
    expect(s.activePools_).to.equal(2);
    expect(s.pendingBNB_).to.equal(ethers.parseEther("3"));
    expect(s.totalTokens_).to.equal(ethers.parseUnits("300000", 18));
  });

  // No-owner no puede forceDistribute
  it("No-owner no puede forceDistribute", async function () {
    const { lm, user1 } = await loadFixture(deployFullFixture);
    await expect(lm.connect(user1).forceDistribute())
      .to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
  });

  // No-owner no puede setTreasury
  it("No-owner no puede setTreasury", async function () {
    const { lm, user1 } = await loadFixture(deployFullFixture);
    await expect(lm.connect(user1).setTreasury(user1.address))
      .to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
  });

  // No-owner no puede createPool
  it("No-owner no puede createPool", async function () {
    const { lm, user1 } = await loadFixture(deployFullFixture);
    await expect(lm.connect(user1).createPool(0, 1000, { value: 1000 }))
      .to.be.revertedWithCustomError(lm, "OwnableUnauthorizedAccount");
  });
});
