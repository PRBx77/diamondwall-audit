import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";

describe("DiamondWallPresale V2", function () {

  async function deployPresaleFixture() {
    const [owner, buyer1, buyer2, buyer3] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const tokenAddr = await token.getAddress();

    const Treasury = await ethers.getContractFactory("DiamondWallTreasuryV4");
    const Venus = await ethers.getContractFactory("MockVenusBNB");
    const venus = await Venus.deploy();
    await venus.waitForDeployment();
    await owner.sendTransaction({ to: await venus.getAddress(), value: ethers.parseEther("100") });
    const treasury = await Treasury.deploy(tokenAddr, await venus.getAddress());
    await treasury.waitForDeployment();
    const treasuryAddr = await treasury.getAddress();

    const Presale = await ethers.getContractFactory("DiamondWallPresale");
    const presale = await Presale.deploy(tokenAddr, treasuryAddr, 620000);
    await presale.waitForDeployment();
    const presaleAddr = await presale.getAddress();

    // Configurar ecosistema
    await treasury.authorizeSeller(presaleAddr, true);
    await token.setPresale(presaleAddr);
    await token.setTreasury(treasuryAddr);
    await token.setPresaleEnabled(true);

    // Enviar tokens al presale
    await token.transfer(presaleAddr, ethers.parseUnits("700000000", 18));

    return { token, treasury, presale, owner, buyer1, buyer2, buyer3, presaleAddr, treasuryAddr };
  }

  describe("Deployment", function () {
    it("Precio configurado a 620000 DWALL/BNB", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      expect(await presale.tokenPriceInBNB()).to.equal(620000);
    });

    it("Límites de compra correctos", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      expect(await presale.minPurchase()).to.equal(ethers.parseEther("0.01"));
      expect(await presale.maxPurchase()).to.equal(ethers.parseEther("10"));
    });

    it("Presale inactiva por defecto", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      expect(await presale.presaleActive()).to.equal(false);
    });

    it("Whitelist deshabilitada por defecto", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      expect(await presale.whitelistEnabled()).to.equal(false);
    });

    it("Tiene 700M DWALL disponibles", async function () {
      const { presale, token, presaleAddr } = await loadFixture(deployPresaleFixture);
      expect(await token.balanceOf(presaleAddr)).to.equal(ethers.parseUnits("700000000", 18));
    });
  });

  describe("Buy Tokens", function () {
    it("Compra exitosa entrega tokens correctamente", async function () {
      const { presale, token, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      const bnbAmount = ethers.parseEther("1");
      // 1 BNB * 620000 = 620000 DWALL
      const expectedTokens = ethers.parseUnits("620000", 18);

      await presale.connect(buyer1).buyTokens({ value: bnbAmount });
      expect(await token.balanceOf(buyer1.address)).to.equal(expectedTokens);
    });

    it("BNB se envía al Treasury", async function () {
      const { presale, buyer1, treasury } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      const bnbAmount = ethers.parseEther("1");
      await presale.connect(buyer1).buyTokens({ value: bnbAmount });

      expect(await treasury.totalBNBReceived()).to.equal(bnbAmount);
    });

    it("Treasury registra el revenue", async function () {
      const { presale, treasury, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") });
      expect(await treasury.totalBNBReceived()).to.equal(ethers.parseEther("1"));
    });

    it("Stats se actualizan correctamente", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") });

      expect(await presale.totalBNBRaised()).to.equal(ethers.parseEther("1"));
      expect(await presale.totalTokensSold()).to.equal(ethers.parseUnits("620000", 18));
      expect(await presale.totalParticipants()).to.equal(1);
    });

    it("User info se registra", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("2") });
      const info = await presale.getUserInfo(buyer1.address);
      expect(info.contribution).to.equal(ethers.parseEther("2"));
      expect(info.tokens).to.equal(ethers.parseUnits("1240000", 18));
      expect(info.participated).to.equal(true);
    });

    it("Múltiples compras del mismo usuario acumulan", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") });
      await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") });

      expect(await presale.totalParticipants()).to.equal(1); // No duplica
      const info = await presale.getUserInfo(buyer1.address);
      expect(info.contribution).to.equal(ethers.parseEther("2"));
    });

    it("Múltiples compradores diferentes", async function () {
      const { presale, buyer1, buyer2, buyer3 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") });
      await presale.connect(buyer2).buyTokens({ value: ethers.parseEther("0.5") });
      await presale.connect(buyer3).buyTokens({ value: ethers.parseEther("2") });

      expect(await presale.totalParticipants()).to.equal(3);
      expect(await presale.totalBNBRaised()).to.equal(ethers.parseEther("3.5"));
    });

    it("Emite evento TokensPurchased", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();

      await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
        .to.emit(presale, "TokensPurchased")
        .withArgs(buyer1.address, ethers.parseEther("1"), ethers.parseUnits("620000", 18));
    });
  });

  describe("Buy Restrictions", function () {
    it("Falla si presale no activa", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
        .to.be.revertedWithCustomError(presale, "PresaleNotActive");
    });

    it("Falla si BNB bajo mínimo", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("0.001") }))
        .to.be.revertedWithCustomError(presale, "BelowMinPurchase");
    });

    it("Falla si supera máximo acumulado", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("9") });
      await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("2") }))
        .to.be.revertedWithCustomError(presale, "AboveMaxPurchase");
    });

    it("Falla si contrato pausado", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      await presale.pause();
      await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
        .to.be.revertedWithCustomError(presale, "EnforcedPause");
    });

    it("Falla con whitelist habilitada y usuario no listado", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      await presale.setWhitelistEnabled(true);
      await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
        .to.be.revertedWithCustomError(presale, "NotWhitelisted");
    });

    it("Whitelist permite compra a usuario listado", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      await presale.setWhitelistEnabled(true);
      await presale.addToWhitelist([buyer1.address]);
      await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
        .to.not.be.reverted;
    });

    it("receive() rechaza BNB directo", async function () {
      const { presale, buyer1, presaleAddr } = await loadFixture(deployPresaleFixture);
      await expect(buyer1.sendTransaction({ to: presaleAddr, value: ethers.parseEther("1") }))
        .to.be.revertedWith("Use buyTokens()");
    });
  });

  describe("Admin Controls", function () {
    it("Start/Stop presale", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      expect(await presale.presaleActive()).to.equal(true);
      await presale.stopPresale();
      expect(await presale.presaleActive()).to.equal(false);
    });

    it("No puede start si ya activa", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      await expect(presale.startPresale())
        .to.be.revertedWithCustomError(presale, "PresaleAlreadyActive");
    });

    it("No puede stop si ya inactiva", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      await expect(presale.stopPresale())
        .to.be.revertedWithCustomError(presale, "PresaleNotActive");
    });

    it("Actualizar precio", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      await presale.updatePrice(500000);
      expect(await presale.tokenPriceInBNB()).to.equal(500000);
    });

    it("Actualizar límites", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      await presale.updateLimits(ethers.parseEther("0.1"), ethers.parseEther("5"));
      expect(await presale.minPurchase()).to.equal(ethers.parseEther("0.1"));
      expect(await presale.maxPurchase()).to.equal(ethers.parseEther("5"));
    });

    it("No permite min > max en límites", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      await expect(presale.updateLimits(ethers.parseEther("5"), ethers.parseEther("1")))
        .to.be.revertedWithCustomError(presale, "InvalidAmount");
    });

    it("Withdraw tokens no vendidos (presale inactiva)", async function () {
      const { presale, token, owner } = await loadFixture(deployPresaleFixture);
      const amount = ethers.parseUnits("1000000", 18);
      await presale.withdrawUnsoldTokens(amount);
      expect(await token.balanceOf(owner.address)).to.equal(
        ethers.parseUnits("300000000", 18) + amount // 150M owner + 1M retirado
      );
    });


    it("No puede withdraw tokens con presale activa", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      await presale.startPresale();
      await expect(presale.withdrawUnsoldTokens(1000))
        .to.be.revertedWithCustomError(presale, "PresaleAlreadyActive");
    });

    it("Withdraw BNB residual", async function () {
      const { presale, owner, presaleAddr } = await loadFixture(deployPresaleFixture);
      // Simular BNB stuck (aunque normalmente va al treasury)
      // Solo testear que falla sin balance
      await expect(presale.withdrawBNB())
        .to.be.revertedWithCustomError(presale, "InvalidAmount");
    });

    it("No-owner no puede controlar presale", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await expect(presale.connect(buyer1).startPresale())
        .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
      await expect(presale.connect(buyer1).updatePrice(100))
        .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
    });
  });

  describe("Whitelist Management", function () {
    it("Agregar múltiples a whitelist", async function () {
      const { presale, buyer1, buyer2 } = await loadFixture(deployPresaleFixture);
      await presale.addToWhitelist([buyer1.address, buyer2.address]);
      expect(await presale.isWhitelisted(buyer1.address)).to.equal(true);
      expect(await presale.isWhitelisted(buyer2.address)).to.equal(true);
    });

    it("Remover de whitelist", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFixture);
      await presale.addToWhitelist([buyer1.address]);
      await presale.removeFromWhitelist([buyer1.address]);
      expect(await presale.isWhitelisted(buyer1.address)).to.equal(false);
    });
  });

  describe("View Functions", function () {
    it("getPresaleInfo devuelve datos completos", async function () {
      const { presale } = await loadFixture(deployPresaleFixture);
      const info = await presale.getPresaleInfo();
      expect(info.price).to.equal(620000);
      expect(info.minBuy).to.equal(ethers.parseEther("0.01"));
      expect(info.maxBuy).to.equal(ethers.parseEther("10"));
      expect(info.remaining).to.equal(ethers.parseUnits("700000000", 18));
      expect(info.active).to.equal(false);
    });
  });
});

describe("DiamondWallPresale - Coverage Extra", function () {

  async function deployPresaleFixture2() {
    const [owner, buyer1, buyer2] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const tokenAddr = await token.getAddress();
    const Treasury = await ethers.getContractFactory("DiamondWallTreasuryV4");
    const Venus = await ethers.getContractFactory("MockVenusBNB");
    const venus = await Venus.deploy();
    await venus.waitForDeployment();
    await owner.sendTransaction({ to: await venus.getAddress(), value: ethers.parseEther("100") });
    const treasury = await Treasury.deploy(tokenAddr, await venus.getAddress());
    await treasury.waitForDeployment();
    const Presale = await ethers.getContractFactory("DiamondWallPresale");
    const presale = await Presale.deploy(tokenAddr, await treasury.getAddress(), 620000);
    await presale.waitForDeployment();
    const presaleAddr = await presale.getAddress();
    await treasury.authorizeSeller(presaleAddr, true);
    await token.setPresale(presaleAddr);
    await token.setTreasury(await treasury.getAddress());
    await token.setPresaleEnabled(true);
    await token.transfer(presaleAddr, ethers.parseUnits("700000000", 18));
    return { token, treasury, presale, owner, buyer1, buyer2, presaleAddr };
  }

  it("setTreasury funciona", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await presale.setTreasury(buyer1.address);
  });

  it("setTreasury no permite address(0)", async function () {
    const { presale } = await loadFixture(deployPresaleFixture2);
    await expect(presale.setTreasury(ethers.ZeroAddress))
      .to.be.revertedWithCustomError(presale, "InvalidAddress");
  });

  it("updatePrice no permite 0", async function () {
    const { presale } = await loadFixture(deployPresaleFixture2);
    await expect(presale.updatePrice(0))
      .to.be.revertedWithCustomError(presale, "InvalidAmount");
  });

  it("withdrawUnsoldTokens falla con balance insuficiente", async function () {
    const { presale } = await loadFixture(deployPresaleFixture2);
    await expect(presale.withdrawUnsoldTokens(ethers.parseUnits("999000000", 18)))
      .to.be.revertedWithCustomError(presale, "InsufficientTokens");
  });

  it("pause/unpause funciona", async function () {
    const { presale } = await loadFixture(deployPresaleFixture2);
    await presale.pause();
    expect(await presale.paused()).to.equal(true);
    await presale.unpause();
    expect(await presale.paused()).to.equal(false);
  });

  it("No-owner no puede pause", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await expect(presale.connect(buyer1).pause())
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  it("No-owner no puede withdrawBNB", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await expect(presale.connect(buyer1).withdrawBNB())
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  it("No-owner no puede withdrawUnsoldTokens", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await expect(presale.connect(buyer1).withdrawUnsoldTokens(1))
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  it("No-owner no puede setTreasury", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await expect(presale.connect(buyer1).setTreasury(buyer1.address))
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  it("No-owner no puede updateLimits", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await expect(presale.connect(buyer1).updateLimits(1, 2))
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  it("updateLimits 0 falla", async function () {
    const { presale } = await loadFixture(deployPresaleFixture2);
    await expect(presale.updateLimits(0, ethers.parseEther("1")))
      .to.be.revertedWithCustomError(presale, "InvalidAmount");
  });

  it("No-owner no puede setWhitelistEnabled", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await expect(presale.connect(buyer1).setWhitelistEnabled(true))
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  it("No-owner no puede addToWhitelist", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFixture2);
    await expect(presale.connect(buyer1).addToWhitelist([buyer1.address]))
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });
});

describe("DiamondWallPresale - Escenarios Reales", function () {

  async function deployPresaleFull() {
    const [owner, buyer1, buyer2, buyer3, buyer4] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Venus = await ethers.getContractFactory("MockVenusBNB");
    const venus = await Venus.deploy();
    await venus.waitForDeployment();
    await owner.sendTransaction({ to: await venus.getAddress(), value: ethers.parseEther("100") });
    const Treasury = await ethers.getContractFactory("DiamondWallTreasuryV4");
    const treasury = await Treasury.deploy(await token.getAddress(), await venus.getAddress());
    await treasury.waitForDeployment();
    const Presale = await ethers.getContractFactory("DiamondWallPresale");
    const presale = await Presale.deploy(await token.getAddress(), await treasury.getAddress(), 620000);
    await presale.waitForDeployment();
    await treasury.authorizeSeller(await presale.getAddress(), true);
    await token.setPresale(await presale.getAddress());
    await token.setTreasury(await treasury.getAddress());
    await token.setPresaleEnabled(true);
    await token.transfer(await presale.getAddress(), ethers.parseUnits("700000000", 18));
    await presale.startPresale();
    return { token, treasury, presale, owner, buyer1, buyer2, buyer3, buyer4 };
  }

  // Escenario: compra mínima exacta
  it("Compra mínima 0.01 BNB", async function () {
    const { presale, token, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("0.01") });
    expect(await token.balanceOf(buyer1.address)).to.equal(ethers.parseUnits("6200", 18));
  });

  // Escenario: compra máxima exacta
  it("Compra máxima 10 BNB", async function () {
    const { presale, token, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("10") });
    expect(await token.balanceOf(buyer1.address)).to.equal(ethers.parseUnits("6200000", 18));
  });

  // Escenario: 4 compradores llenan presale
  it("4 compradores secuenciales", async function () {
    const { presale, buyer1, buyer2, buyer3, buyer4 } = await loadFixture(deployPresaleFull);
    for (const b of [buyer1, buyer2, buyer3, buyer4]) {
      await presale.connect(b).buyTokens({ value: ethers.parseEther("5") });
    }
    expect(await presale.totalParticipants()).to.equal(4);
    expect(await presale.totalBNBRaised()).to.equal(ethers.parseEther("20"));
  });

  // Escenario: BNB va al treasury correctamente con split
  it("BNB split: 50% Venus, 45% pools, 5% admin", async function () {
    const { presale, treasury, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("10") });
    expect(await treasury.totalBNBInVenus()).to.equal(ethers.parseEther("5"));
    expect(await treasury.totalBNBAdminFees()).to.equal(ethers.parseEther("0.5"));
  });

  // Escenario: comprar justo por debajo del mínimo
  it("Compra 0.005 BNB falla", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("0.005") }))
      .to.be.revertedWithCustomError(presale, "BelowMinPurchase");
  });

  // Escenario: stop presale y intentar comprar
  it("Compra tras stop presale falla", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.stopPresale();
    await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
      .to.be.revertedWithCustomError(presale, "PresaleNotActive");
  });

  // Escenario: actualizar precio y comprar
  it("Cambiar precio afecta compras", async function () {
    const { presale, token, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.updatePrice(1000000); // 1M DWALL/BNB
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") });
    expect(await token.balanceOf(buyer1.address)).to.equal(ethers.parseUnits("1000000", 18));
  });

  // Escenario: whitelist habilitada bloquea no-whitelisted
  it("Whitelist bloquea y permite correctamente", async function () {
    const { presale, buyer1, buyer2 } = await loadFixture(deployPresaleFull);
    await presale.setWhitelistEnabled(true);
    await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
      .to.be.revertedWithCustomError(presale, "NotWhitelisted");
    await presale.addToWhitelist([buyer1.address]);
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") });
  });

  // Escenario: removeFromWhitelist funciona
  it("removeFromWhitelist bloquea acceso", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.setWhitelistEnabled(true);
    await presale.addToWhitelist([buyer1.address]);
    await presale.removeFromWhitelist([buyer1.address]);
    await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("1") }))
      .to.be.revertedWithCustomError(presale, "NotWhitelisted");
  });

  // Escenario: withdraw unsold tras cerrar presale
  it("Withdraw unsold devuelve tokens al owner", async function () {
    const { presale, token, owner } = await loadFixture(deployPresaleFull);
    await presale.connect(owner).stopPresale();
    const ownerBefore = await token.balanceOf(owner.address);
    await presale.withdrawUnsoldTokens(ethers.parseUnits("100000000", 18));
    expect(await token.balanceOf(owner.address)).to.be.gt(ownerBefore);
  });

  // Escenario: setTreasury cambia destino
  it("setTreasury actualiza dirección", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.setTreasury(buyer1.address);
  });

  // Escenario: múltiples compras del mismo usuario hasta el máximo
  it("Compras incrementales hasta máximo", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("3") });
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("3") });
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("3") });
    await expect(presale.connect(buyer1).buyTokens({ value: ethers.parseEther("2") }))
      .to.be.revertedWithCustomError(presale, "AboveMaxPurchase");
  });

  // Escenario: getPresaleInfo tras varias compras
  it("getPresaleInfo refleja estado real", async function () {
    const { presale, buyer1, buyer2 } = await loadFixture(deployPresaleFull);
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("5") });
    await presale.connect(buyer2).buyTokens({ value: ethers.parseEther("3") });
    const info = await presale.getPresaleInfo();
    expect(info.raised).to.equal(ethers.parseEther("8"));
    expect(info.participants).to.equal(2);
    expect(info.active).to.equal(true);
  });

  // Escenario: updateLimits y verificar
  it("updateLimits cambia min/max", async function () {
    const { presale } = await loadFixture(deployPresaleFull);
    await presale.updateLimits(ethers.parseEther("0.1"), ethers.parseEther("5"));
    expect(await presale.minPurchase()).to.equal(ethers.parseEther("0.1"));
    expect(await presale.maxPurchase()).to.equal(ethers.parseEther("5"));
  });

  // Escenario: no-owner no puede stopPresale
  it("No-owner no puede stopPresale", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await expect(presale.connect(buyer1).stopPresale())
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  // Escenario: no-owner no puede removeFromWhitelist
  it("No-owner no puede removeFromWhitelist", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await expect(presale.connect(buyer1).removeFromWhitelist([buyer1.address]))
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  // Escenario: getUserInfo detallado
  it("getUserInfo refleja múltiples compras", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("2") });
    await presale.connect(buyer1).buyTokens({ value: ethers.parseEther("3") });
    const info = await presale.getUserInfo(buyer1.address);
    expect(info.contribution).to.equal(ethers.parseEther("5"));
    expect(info.participated).to.equal(true);
  });

  // Escenario: no-owner no puede unpause
  it("No-owner no puede unpause", async function () {
    const { presale, buyer1 } = await loadFixture(deployPresaleFull);
    await presale.pause();
    await expect(presale.connect(buyer1).unpause())
      .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
  });

  // Tests para setLiquidityManager y auto-transfer en stopPresale
  describe("LiquidityManager auto-transfer", function () {
    it("setLiquidityManager actualiza correctamente", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFull);
      await presale.setLiquidityManager(buyer1.address);
      expect(await presale.liquidityManager()).to.equal(buyer1.address);
    });
    it("setLiquidityManager con address(0) falla", async function () {
      const { presale } = await loadFixture(deployPresaleFull);
      await expect(presale.setLiquidityManager(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(presale, "InvalidAddress");
    });
    it("setLiquidityManager no-owner falla", async function () {
      const { presale, buyer1 } = await loadFixture(deployPresaleFull);
      await expect(presale.connect(buyer1).setLiquidityManager(buyer1.address))
        .to.be.revertedWithCustomError(presale, "OwnableUnauthorizedAccount");
    });
    it("stopPresale transfiere remanente automáticamente al LiquidityManager", async function () {
      const { presale, buyer1, token } = await loadFixture(deployPresaleFull);
      const presaleAddr = await presale.getAddress();
      const lmAddress = buyer1.address;
      await presale.setLiquidityManager(lmAddress);
      const balBefore = await token.balanceOf(presaleAddr);
      await presale.stopPresale();
      const lmBalance = await token.balanceOf(lmAddress);
      expect(lmBalance).to.equal(balBefore);
      expect(await token.balanceOf(presaleAddr)).to.equal(0);
    });
    it("stopPresale sin liquidityManager configurado no transfiere", async function () {
      const { presale, token } = await loadFixture(deployPresaleFull);
      const presaleAddr = await presale.getAddress();
      const balBefore = await token.balanceOf(presaleAddr);
      await presale.stopPresale();
      expect(await token.balanceOf(presaleAddr)).to.equal(balBefore);
    });
    it("stopPresale con balance 0 no falla aunque LM esté configurado", async function () {
      const { presale, buyer1, token } = await loadFixture(deployPresaleFull);
      const presaleAddr = await presale.getAddress();
      await presale.setLiquidityManager(buyer1.address);
      await presale.stopPresale();
      await presale.startPresale();
      await presale.stopPresale();
      expect(await token.balanceOf(presaleAddr)).to.equal(0);
    });
  });
});
