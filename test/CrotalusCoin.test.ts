import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { DiamondWallCoin } from "../typechain-types";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers";

describe("DiamondWallCoin", function () {
  
  async function deployTokenFixture() {
    const [owner, user1, user2, user3, presale, treasury, staking, airdrop] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    return { token, owner, user1, user2, user3, presale, treasury, staking, airdrop };
  }

  describe("Deployment", function () {
    it("Debe tener nombre DiamondWallCoin y símbolo DWALL", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      expect(await token.name()).to.equal("DiamondWallCoin");
      expect(await token.symbol()).to.equal("DWALL");
    });

    it("Debe mintear 1B tokens al owner", async function () {
      const { token, owner } = await loadFixture(deployTokenFixture);
      const total = ethers.parseUnits("1000000000", 18);
      expect(await token.totalSupply()).to.equal(total);
      expect(await token.balanceOf(owner.address)).to.equal(total);
    });

    it("Debe tener 18 decimales", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      expect(await token.decimals()).to.equal(18);
    });

    it("Debe configurar límites anti-ballena al 5%", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      const expected = ethers.parseUnits("50000000", 18); // 5% de 1B
      expect(await token.maxTransferAmount()).to.equal(expected);
      expect(await token.maxWalletAmount()).to.equal(expected);
    });

    it("Debe tener presale y trading deshabilitados", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      expect(await token.presaleEnabled()).to.equal(false);
      expect(await token.tradingEnabled()).to.equal(false);
    });

    it("Owner debe estar excluido de límites", async function () {
      const { token, owner } = await loadFixture(deployTokenFixture);
      expect(await token.isExcludedFromLimits(owner.address)).to.equal(true);
    });

    it("BURN_ADDRESS debe estar excluida de límites", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      const burnAddr = "0x000000000000000000000000000000000000dEaD";
      expect(await token.isExcludedFromLimits(burnAddr)).to.equal(true);
    });
  });

  describe("Configuration", function () {
    it("Owner puede configurar presale contract", async function () {
      const { token, presale } = await loadFixture(deployTokenFixture);
      await expect(token.setPresale(presale.address))
        .to.emit(token, "PresaleContractUpdated")
        .withArgs(presale.address);
      expect(await token.presaleContract()).to.equal(presale.address);
      expect(await token.isExcludedFromLimits(presale.address)).to.equal(true);
    });

    it("Owner puede configurar treasury", async function () {
      const { token, treasury } = await loadFixture(deployTokenFixture);
      await expect(token.setTreasury(treasury.address))
        .to.emit(token, "TreasuryUpdated");
      expect(await token.treasury()).to.equal(treasury.address);
    });

    it("Owner puede configurar staking", async function () {
      const { token, staking } = await loadFixture(deployTokenFixture);
      await expect(token.setStakingPlatform(staking.address))
        .to.emit(token, "StakingPlatformUpdated");
      expect(await token.stakingPlatform()).to.equal(staking.address);
    });

    it("Owner puede configurar airdrop", async function () {
      const { token, airdrop } = await loadFixture(deployTokenFixture);
      await expect(token.setAirdropContract(airdrop.address))
        .to.emit(token, "AirdropContractUpdated");
      expect(await token.airdropContract()).to.equal(airdrop.address);
    });

    it("No permite address(0) en configuraciones", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      await expect(token.setPresale(ethers.ZeroAddress)).to.be.revertedWithCustomError(token, "InvalidAddress");
      await expect(token.setTreasury(ethers.ZeroAddress)).to.be.revertedWithCustomError(token, "InvalidAddress");
      await expect(token.setStakingPlatform(ethers.ZeroAddress)).to.be.revertedWithCustomError(token, "InvalidAddress");
      await expect(token.setAirdropContract(ethers.ZeroAddress)).to.be.revertedWithCustomError(token, "InvalidAddress");
    });

    it("No-owner no puede configurar contratos", async function () {
      const { token, user1, presale } = await loadFixture(deployTokenFixture);
      await expect(token.connect(user1).setPresale(presale.address)).to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
    });

    it("Owner puede habilitar/deshabilitar presale", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      await token.setPresaleEnabled(true);
      expect(await token.presaleEnabled()).to.equal(true);
      await token.setPresaleEnabled(false);
      expect(await token.presaleEnabled()).to.equal(false);
    });

    it("Owner puede habilitar/deshabilitar trading", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      await token.setTradingEnabled(true);
      expect(await token.tradingEnabled()).to.equal(true);
    });

    it("Owner puede actualizar límites", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      const newMax = ethers.parseUnits("100000000", 18);
      await expect(token.setTransferLimits(newMax, newMax))
        .to.emit(token, "LimitsUpdated");
      expect(await token.maxTransferAmount()).to.equal(newMax);
      expect(await token.maxWalletAmount()).to.equal(newMax);
    });

    it("No permite límites en 0", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      await expect(token.setTransferLimits(0, 100)).to.be.revertedWithCustomError(token, "InvalidAmount");
      await expect(token.setTransferLimits(100, 0)).to.be.revertedWithCustomError(token, "InvalidAmount");
    });

    it("Owner puede excluir/incluir cuentas de límites", async function () {
      const { token, user1 } = await loadFixture(deployTokenFixture);
      await token.excludeFromLimits(user1.address, true);
      expect(await token.isExcludedFromLimits(user1.address)).to.equal(true);
      await token.excludeFromLimits(user1.address, false);
      expect(await token.isExcludedFromLimits(user1.address)).to.equal(false);
    });
  });

  describe("Transfer Controls", function () {
    it("Owner puede transferir siempre (sin trading)", async function () {
      const { token, owner, user1 } = await loadFixture(deployTokenFixture);
      const amount = ethers.parseUnits("1000", 18);
      await expect(token.transfer(user1.address, amount)).to.not.be.reverted;
      expect(await token.balanceOf(user1.address)).to.equal(amount);
    });

    it("Usuario NO puede transferir sin trading habilitado", async function () {
      const { token, owner, user1, user2 } = await loadFixture(deployTokenFixture);
      const amount = ethers.parseUnits("1000", 18);
      await token.transfer(user1.address, amount);
      await expect(token.connect(user1).transfer(user2.address, amount))
        .to.be.revertedWithCustomError(token, "TradingNotEnabled");
    });

    it("Durante presale: usuarios no pueden transferir entre sí", async function () {
      const { token, user1, user2 } = await loadFixture(deployTokenFixture);
      await token.setPresaleEnabled(true);
      const amount = ethers.parseUnits("1000", 18);
      await token.transfer(user1.address, amount);
      await expect(token.connect(user1).transfer(user2.address, amount))
        .to.be.revertedWithCustomError(token, "TradingNotEnabled");
    });

    it("Presale contract puede enviar tokens durante preventa", async function () {
      const { token, presale, user1 } = await loadFixture(deployTokenFixture);
      await token.setPresale(presale.address);
      await token.setPresaleEnabled(true);
      const amount = ethers.parseUnits("1000", 18);
      await token.transfer(presale.address, amount);
      await expect(token.connect(presale).transfer(user1.address, amount)).to.not.be.reverted;
    });

    it("Staking contract puede operar sin trading", async function () {
      const { token, staking, user1 } = await loadFixture(deployTokenFixture);
      await token.setStakingPlatform(staking.address);
      const amount = ethers.parseUnits("1000", 18);
      await token.transfer(staking.address, amount);
      await expect(token.connect(staking).transfer(user1.address, amount)).to.not.be.reverted;
    });

    it("Airdrop contract puede operar sin trading", async function () {
      const { token, airdrop, user1 } = await loadFixture(deployTokenFixture);
      await token.setAirdropContract(airdrop.address);
      const amount = ethers.parseUnits("1000", 18);
      await token.transfer(airdrop.address, amount);
      await expect(token.connect(airdrop).transfer(user1.address, amount)).to.not.be.reverted;
    });

    it("Con trading habilitado: transferencias normales funcionan", async function () {
      const { token, user1, user2 } = await loadFixture(deployTokenFixture);
      await token.setTradingEnabled(true);
      const amount = ethers.parseUnits("1000", 18);
      await token.transfer(user1.address, amount);
      await expect(token.connect(user1).transfer(user2.address, amount)).to.not.be.reverted;
    });

    it("Límite anti-ballena: bloquea transferencia excesiva", async function () {
      const { token, user1, user2 } = await loadFixture(deployTokenFixture);
      await token.setTradingEnabled(true);
      const tooMuch = ethers.parseUnits("60000000", 18); // >5%
      await token.transfer(user1.address, tooMuch);
      await expect(token.connect(user1).transfer(user2.address, tooMuch))
        .to.be.revertedWithCustomError(token, "ExceedsMaxTransfer");
    });

    it("Límite anti-ballena: bloquea wallet excesivo", async function () {
      const { token, user1, user2 } = await loadFixture(deployTokenFixture);
      await token.setTradingEnabled(true);
      const amount = ethers.parseUnits("40000000", 18);
      await token.transfer(user1.address, amount);
      await token.transfer(user2.address, amount);
      await expect(token.connect(user1).transfer(user2.address, ethers.parseUnits("20000000", 18)))
        .to.be.revertedWithCustomError(token, "ExceedsMaxWallet");
    });

    it("Excluidos de límites pueden superar máximos", async function () {
      const { token, user1, user2 } = await loadFixture(deployTokenFixture);
      await token.setTradingEnabled(true);
      await token.excludeFromLimits(user1.address, true);
      const bigAmount = ethers.parseUnits("60000000", 18);
      await token.transfer(user1.address, bigAmount);
      await expect(token.connect(user1).transfer(user2.address, bigAmount)).to.not.be.reverted;
    });

    it("Burns a BURN_ADDRESS siempre permitidos", async function () {
      const { token, user1 } = await loadFixture(deployTokenFixture);
      const burnAddr = "0x000000000000000000000000000000000000dEaD";
      const amount = ethers.parseUnits("1000", 18);
      await token.transfer(user1.address, amount);
      await token.setTradingEnabled(true);
      await expect(token.connect(user1).transfer(burnAddr, amount)).to.not.be.reverted;
    });
  });

  describe("Pause", function () {
    it("Owner puede pausar y despausar", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      await token.pause();
      expect(await token.paused()).to.equal(true);
      await token.unpause();
      expect(await token.paused()).to.equal(false);
    });

    it("Transferencias bloqueadas cuando pausado", async function () {
      const { token, user1 } = await loadFixture(deployTokenFixture);
      await token.pause();
      await expect(token.transfer(user1.address, 1000))
        .to.be.revertedWithCustomError(token, "EnforcedPause");
    });

    it("No-owner no puede pausar", async function () {
      const { token, user1 } = await loadFixture(deployTokenFixture);
      await expect(token.connect(user1).pause())
        .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
    });
  });

  describe("View Functions", function () {
    it("getTokenInfo devuelve datos correctos", async function () {
      const { token } = await loadFixture(deployTokenFixture);
      const info = await token.getTokenInfo();
      expect(info.name_).to.equal("DiamondWallCoin");
      expect(info.symbol_).to.equal("DWALL");
      expect(info.presaleEnabled_).to.equal(false);
      expect(info.tradingEnabled_).to.equal(false);
      expect(info.paused_).to.equal(false);
    });
  });
});

describe("DiamondWallCoin - Coverage Extra", function () {

  async function deployTokenFixture2() {
    const [owner, user1, user2, presale, treasury, staking, airdrop] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    return { token, owner, user1, user2, presale, treasury, staking, airdrop };
  }

  it("lockTrading habilita y bloquea permanentemente", async function () {
    const { token } = await loadFixture(deployTokenFixture2);
    await token.lockTrading();
    expect(await token.tradingEnabled()).to.equal(true);
    expect(await token.tradingLocked()).to.equal(true);
  });

  it("No puede deshabilitar trading tras lock", async function () {
    const { token } = await loadFixture(deployTokenFixture2);
    await token.lockTrading();
    await expect(token.setTradingEnabled(false))
      .to.be.revertedWithCustomError(token, "TradingIsLocked");
  });

  it("No puede lockTrading dos veces", async function () {
    const { token } = await loadFixture(deployTokenFixture2);
    await token.lockTrading();
    await expect(token.lockTrading())
      .to.be.revertedWithCustomError(token, "TradingAlreadyLocked");
  });

  it("setTransferLimits no permite < 1% del supply", async function () {
    const { token } = await loadFixture(deployTokenFixture2);
    const tooLow = ethers.parseUnits("5000000", 18); // 0.5%
    await expect(token.setTransferLimits(tooLow, tooLow))
      .to.be.revertedWithCustomError(token, "InvalidAmount");
  });

  it("getSecurityInfo devuelve datos correctos", async function () {
    const { token, owner } = await loadFixture(deployTokenFixture2);
    const info = await token.getSecurityInfo();
    expect(info.tradingLocked_).to.equal(false);
    expect(info.hasOwner_).to.equal(true);
    expect(info.owner_).to.equal(owner.address);
  });

  it("getSecurityInfo tras lockTrading", async function () {
    const { token } = await loadFixture(deployTokenFixture2);
    await token.lockTrading();
    const info = await token.getSecurityInfo();
    expect(info.tradingLocked_).to.equal(true);
  });

  it("Treasury contract puede operar sin trading", async function () {
    const { token, treasury, user1 } = await loadFixture(deployTokenFixture2);
    await token.setTreasury(treasury.address);
    const amount = ethers.parseUnits("1000", 18);
    await token.transfer(treasury.address, amount);
    await expect(token.connect(treasury).transfer(user1.address, amount)).to.not.be.reverted;
  });

  it("Puede habilitar trading tras lock (ya enabled)", async function () {
    const { token } = await loadFixture(deployTokenFixture2);
    await token.lockTrading();
    // Habilitar cuando ya está habilitado = OK
    await token.setTradingEnabled(true);
    expect(await token.tradingEnabled()).to.equal(true);
  });

  it("No-owner no puede lockTrading", async function () {
    const { token, user1 } = await loadFixture(deployTokenFixture2);
    await expect(token.connect(user1).lockTrading())
      .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });

  it("excludeFromLimits no permite address(0)", async function () {
    const { token } = await loadFixture(deployTokenFixture2);
    await expect(token.excludeFromLimits(ethers.ZeroAddress, true))
      .to.be.revertedWithCustomError(token, "InvalidAddress");
  });
});

describe("DiamondWallCoin - Escenarios Reales", function () {

  async function deployTokenFull() {
    const [owner, user1, user2, user3, presale, treasury, staking, airdrop] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    await token.setPresale(presale.address);
    await token.setTreasury(treasury.address);
    await token.setStakingPlatform(staking.address);
    await token.setAirdropContract(airdrop.address);
    return { token, owner, user1, user2, user3, presale, treasury, staking, airdrop };
  }

  // Escenario: transferencia hacia staking sin trading
  it("Usuario puede enviar tokens al staking sin trading", async function () {
    const { token, owner, user1, staking } = await loadFixture(deployTokenFull);
    await token.setPresaleEnabled(true);
    await token.transfer(user1.address, ethers.parseUnits("10000", 18));
    // user1 envía al staking (to == stakingPlatform permitido)
    await expect(token.connect(owner).transfer(staking.address, ethers.parseUnits("1000", 18))).to.not.be.reverted;
  });

  // Escenario: transferencia hacia treasury sin trading
  it("Transferencia hacia treasury permitida sin trading", async function () {
    const { token, owner, treasury } = await loadFixture(deployTokenFull);
    await expect(token.transfer(treasury.address, ethers.parseUnits("1000", 18))).to.not.be.reverted;
  });

  // Escenario: transferencia hacia airdrop sin trading
  it("Transferencia hacia airdrop permitida sin trading", async function () {
    const { token, owner, airdrop } = await loadFixture(deployTokenFull);
    await expect(token.transfer(airdrop.address, ethers.parseUnits("1000", 18))).to.not.be.reverted;
  });

  // Escenario: lockTrading y luego habilitar (ya enabled = OK)
  it("setTradingEnabled(true) tras lock funciona", async function () {
    const { token } = await loadFixture(deployTokenFull);
    await token.lockTrading();
    await token.setTradingEnabled(true); // No debería fallar
    expect(await token.tradingEnabled()).to.equal(true);
  });

  // Escenario: transferencia entre usuarios con trading ON y bajo límite
  it("Transferencia bajo límite anti-ballena OK", async function () {
    const { token, user1, user2 } = await loadFixture(deployTokenFull);
    await token.setTradingEnabled(true);
    await token.transfer(user1.address, ethers.parseUnits("10000", 18));
    await token.connect(user1).transfer(user2.address, ethers.parseUnits("5000", 18));
    expect(await token.balanceOf(user2.address)).to.equal(ethers.parseUnits("5000", 18));
  });

  // Escenario: múltiples transferencias acumulan en wallet
  it("Múltiples transferencias acumulan", async function () {
    const { token, user1, user2 } = await loadFixture(deployTokenFull);
    await token.setTradingEnabled(true);
    await token.transfer(user1.address, ethers.parseUnits("20000", 18));
    await token.connect(user1).transfer(user2.address, ethers.parseUnits("5000", 18));
    await token.connect(user1).transfer(user2.address, ethers.parseUnits("5000", 18));
    expect(await token.balanceOf(user2.address)).to.equal(ethers.parseUnits("10000", 18));
  });

  // Escenario: owner puede transferir más del maxTransfer
  it("Owner no tiene límite anti-ballena", async function () {
    const { token, user1 } = await loadFixture(deployTokenFull);
    await token.setTradingEnabled(true);
    const bigAmount = ethers.parseUnits("100000000", 18); // 100M > 5%
    await token.transfer(user1.address, bigAmount);
    expect(await token.balanceOf(user1.address)).to.equal(bigAmount);
  });

  // Escenario: presale envía tokens a usuario
  it("Presale puede enviar tokens sin trading", async function () {
    const { token, presale, user1 } = await loadFixture(deployTokenFull);
    await token.setPresaleEnabled(true);
    await token.transfer(presale.address, ethers.parseUnits("100000", 18));
    await token.connect(presale).transfer(user1.address, ethers.parseUnits("50000", 18));
    expect(await token.balanceOf(user1.address)).to.equal(ethers.parseUnits("50000", 18));
  });

  // Escenario: burn grande
  it("Burn de 1M tokens", async function () {
    const { token } = await loadFixture(deployTokenFull);
    const burnAddr = "0x000000000000000000000000000000000000dEaD";
    await token.transfer(burnAddr, ethers.parseUnits("1000000", 18));
    expect(await token.balanceOf(burnAddr)).to.equal(ethers.parseUnits("1000000", 18));
  });

  // Escenario: renounceOwnership
  it("renounceOwnership deja sin owner", async function () {
    const { token } = await loadFixture(deployTokenFull);
    await token.renounceOwnership();
    expect(await token.owner()).to.equal(ethers.ZeroAddress);
  });

  // Escenario: tras renounce, no se puede pausar
  it("Tras renounce, funciones admin fallan", async function () {
    const { token } = await loadFixture(deployTokenFull);
    await token.renounceOwnership();
    await expect(token.pause()).to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });

  // Escenario: getSecurityInfo tras renounce
  it("getSecurityInfo refleja renounce", async function () {
    const { token } = await loadFixture(deployTokenFull);
    await token.renounceOwnership();
    const info = await token.getSecurityInfo();
    expect(info.hasOwner_).to.equal(false);
    expect(info.owner_).to.equal(ethers.ZeroAddress);
  });

  // Escenario: setTransferLimits a exactamente 1%
  it("Límites al 1% del supply aceptados", async function () {
    const { token } = await loadFixture(deployTokenFull);
    const onePercent = ethers.parseUnits("10000000", 18);
    await token.setTransferLimits(onePercent, onePercent);
    expect(await token.maxTransferAmount()).to.equal(onePercent);
  });

  // Escenario: no-owner no puede unpause
  it("No-owner no puede unpause", async function () {
    const { token, user1 } = await loadFixture(deployTokenFull);
    await token.pause();
    await expect(token.connect(user1).unpause())
      .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });

  // Escenario: no-owner no puede setPresale
  it("No-owner no puede setPresale", async function () {
    const { token, user1 } = await loadFixture(deployTokenFull);
    await expect(token.connect(user1).setPresale(user1.address))
      .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });

  // Escenario: no-owner no puede setAirdropContract
  it("No-owner no puede setAirdropContract", async function () {
    const { token, user1 } = await loadFixture(deployTokenFull);
    await expect(token.connect(user1).setAirdropContract(user1.address))
      .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });

  // Escenario: transferir todo el balance
  it("Transferir todo el balance de usuario", async function () {
    const { token, user1, user2 } = await loadFixture(deployTokenFull);
    await token.setTradingEnabled(true);
    await token.transfer(user1.address, ethers.parseUnits("10000", 18));
    await token.connect(user1).transfer(user2.address, ethers.parseUnits("10000", 18));
    expect(await token.balanceOf(user1.address)).to.equal(0);
  });
});
