import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";

describe("DiamondWallAirdrop", function () {

  async function deployAirdropFixture() {
    const [owner, user1, user2, user3, user4] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Airdrop = await ethers.getContractFactory("DiamondWallAirdrop");
    const airdrop = await Airdrop.deploy(await token.getAddress());
    await airdrop.waitForDeployment();
    await token.setAirdropContract(await airdrop.getAddress());
    await token.transfer(await airdrop.getAddress(), ethers.parseUnits("150000000", 18));
    return { token, airdrop, owner, user1, user2, user3, user4 };
  }

  describe("Deployment", function () {
    it("Claim amount 100 DWALL", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      expect(await airdrop.claimAmount()).to.equal(ethers.parseUnits("100", 18));
    });

    it("Max 250 claims", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      expect(await airdrop.maxTotalClaims()).to.equal(250);
    });

    it("Stats en 0", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      const s = await airdrop.getAirdropStats();
      expect(s.campaigns_).to.equal(0);
      expect(s.recipients_).to.equal(0);
    });

    it("150M disponibles", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      const s = await airdrop.getAirdropStats();
      expect(s.remaining_).to.equal(ethers.parseUnits("150000000", 18));
    });
  });

  describe("Claim Público", function () {
    it("Usuario reclama 100 DWALL sin ser owner", async function () {
      const { airdrop, token, user1 } = await loadFixture(deployAirdropFixture);
      await airdrop.connect(user1).claimAirdrop();
      expect(await token.balanceOf(user1.address)).to.equal(ethers.parseUnits("100", 18));
    });

    it("Emite evento AirdropClaimed", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.connect(user1).claimAirdrop())
        .to.emit(airdrop, "AirdropClaimed")
        .withArgs(user1.address, ethers.parseUnits("100", 18));
    });

    it("Incrementa totalPublicClaims y totalRecipients", async function () {
      const { airdrop, user1, user2 } = await loadFixture(deployAirdropFixture);
      await airdrop.connect(user1).claimAirdrop();
      await airdrop.connect(user2).claimAirdrop();
      expect(await airdrop.totalPublicClaims()).to.equal(2);
      expect(await airdrop.totalRecipients()).to.equal(2);
    });

    it("No puede reclamar dos veces", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await airdrop.connect(user1).claimAirdrop();
      await expect(airdrop.connect(user1).claimAirdrop())
        .to.be.revertedWithCustomError(airdrop, "AlreadyClaimed");
    });

    it("getPublicClaimStats correcto", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await airdrop.connect(user1).claimAirdrop();
      const s = await airdrop.getPublicClaimStats();
      expect(s.claimAmount_).to.equal(ethers.parseUnits("100", 18));
      expect(s.totalClaimed_).to.equal(1);
      expect(s.remaining_).to.equal(249);
    });

    it("getUserAirdropInfo con hasClaimedFree", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await airdrop.connect(user1).claimAirdrop();
      const info = await airdrop.getUserAirdropInfo(user1.address);
      expect(info.totalReceived).to.equal(ethers.parseUnits("100", 18));
      expect(info.hasReceived).to.equal(true);
      expect(info.hasClaimedFree).to.equal(true);
    });

    it("Falla cuando pausado", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await airdrop.pause();
      await expect(airdrop.connect(user1).claimAirdrop())
        .to.be.revertedWithCustomError(airdrop, "EnforcedPause");
    });

    it("Múltiples usuarios reclaman", async function () {
      const { airdrop, token, user1, user2, user3, user4 } = await loadFixture(deployAirdropFixture);
      await airdrop.connect(user1).claimAirdrop();
      await airdrop.connect(user2).claimAirdrop();
      await airdrop.connect(user3).claimAirdrop();
      await airdrop.connect(user4).claimAirdrop();
      expect(await airdrop.totalPublicClaims()).to.equal(4);
      expect(await token.balanceOf(user3.address)).to.equal(ethers.parseUnits("100", 18));
    });
  });

  describe("Campañas Admin", function () {
    it("executeAirdrop funciona", async function () {
      const { airdrop, token, user1, user2 } = await loadFixture(deployAirdropFixture);
      await airdrop.executeAirdrop("Campaign1", [user1.address, user2.address],
        [ethers.parseUnits("1000", 18), ethers.parseUnits("2000", 18)]);
      expect(await token.balanceOf(user1.address)).to.equal(ethers.parseUnits("1000", 18));
      expect(await token.balanceOf(user2.address)).to.equal(ethers.parseUnits("2000", 18));
      expect(await airdrop.totalAirdrops()).to.equal(1);
    });

    it("singleAirdrop funciona", async function () {
      const { airdrop, token, user1 } = await loadFixture(deployAirdropFixture);
      await airdrop.singleAirdrop(user1.address, ethers.parseUnits("5000", 18));
      expect(await token.balanceOf(user1.address)).to.equal(ethers.parseUnits("5000", 18));
    });

    it("No-owner no puede executeAirdrop", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.connect(user1).executeAirdrop("Hack", [user1.address], [1000]))
        .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
    });

    it("Falla arrays vacíos", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.executeAirdrop("Empty", [], []))
        .to.be.revertedWithCustomError(airdrop, "EmptyArray");
    });

    it("Falla arrays desiguales", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.executeAirdrop("Bad", [user1.address], [100, 200]))
        .to.be.revertedWithCustomError(airdrop, "ArrayLengthMismatch");
    });

    it("Falla address(0)", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.executeAirdrop("Bad", [ethers.ZeroAddress], [100]))
        .to.be.revertedWithCustomError(airdrop, "InvalidAddress");
    });

    it("Falla amount 0", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.executeAirdrop("Bad", [user1.address], [0]))
        .to.be.revertedWithCustomError(airdrop, "InvalidAmount");
    });

    it("Falla balance insuficiente", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.executeAirdrop("Big", [user1.address], [ethers.parseUnits("200000000", 18)]))
        .to.be.revertedWithCustomError(airdrop, "InsufficientBalance");
    });
  });

  describe("Admin Config", function () {
    it("setClaimConfig cambia valores", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      await airdrop.setClaimConfig(ethers.parseUnits("200", 18), 500);
      expect(await airdrop.claimAmount()).to.equal(ethers.parseUnits("200", 18));
      expect(await airdrop.maxTotalClaims()).to.equal(500);
    });

    it("setClaimConfig falla con 0", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.setClaimConfig(0, 100))
        .to.be.revertedWithCustomError(airdrop, "InvalidAmount");
    });

    it("withdrawTokens", async function () {
      const { airdrop, token, owner } = await loadFixture(deployAirdropFixture);
      const balBefore = await token.balanceOf(owner.address);
      await airdrop.withdrawTokens(ethers.parseUnits("1000000", 18));
      expect(await token.balanceOf(owner.address)).to.equal(balBefore + ethers.parseUnits("1000000", 18));
    });

    it("burnTokens", async function () {
      const { airdrop, token } = await loadFixture(deployAirdropFixture);
      await airdrop.burnTokens(ethers.parseUnits("1000000", 18));
      const burnAddr = "0x000000000000000000000000000000000000dEaD";
      expect(await token.balanceOf(burnAddr)).to.equal(ethers.parseUnits("1000000", 18));
    });

    it("pause/unpause", async function () {
      const { airdrop } = await loadFixture(deployAirdropFixture);
      await airdrop.pause();
      expect(await airdrop.paused()).to.equal(true);
      await airdrop.unpause();
      expect(await airdrop.paused()).to.equal(false);
    });

    it("No-owner no puede admin", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await expect(airdrop.connect(user1).withdrawTokens(1))
        .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
      await expect(airdrop.connect(user1).burnTokens(1))
        .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
      await expect(airdrop.connect(user1).pause())
        .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
      await expect(airdrop.connect(user1).setClaimConfig(1, 1))
        .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
    });
  });

  describe("View Functions", function () {
    it("getCampaignInfo", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      await airdrop.executeAirdrop("Test", [user1.address], [ethers.parseUnits("500", 18)]);
      const c = await airdrop.getCampaignInfo(0);
      expect(c.name).to.equal("Test");
      expect(c.executed).to.equal(true);
    });

    it("getUserAirdropInfo sin actividad", async function () {
      const { airdrop, user1 } = await loadFixture(deployAirdropFixture);
      const info = await airdrop.getUserAirdropInfo(user1.address);
      expect(info.totalReceived).to.equal(0);
      expect(info.hasReceived).to.equal(false);
      expect(info.hasClaimedFree).to.equal(false);
    });
  });
});

describe("DiamondWallAirdrop - Escenarios Reales", function () {

  async function deployAirdropFull() {
    const [owner, user1, user2, user3, user4, user5] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Airdrop = await ethers.getContractFactory("DiamondWallAirdrop");
    const airdrop = await Airdrop.deploy(await token.getAddress());
    await airdrop.waitForDeployment();
    await token.setAirdropContract(await airdrop.getAddress());
    await token.transfer(await airdrop.getAddress(), ethers.parseUnits("150000000", 18));
    return { token, airdrop, owner, user1, user2, user3, user4, user5 };
  }

  // Escenario: múltiples usuarios claim público en secuencia
  it("5 usuarios reclaman airdrop en secuencia", async function () {
    const { airdrop, token, user1, user2, user3, user4, user5 } = await loadFixture(deployAirdropFull);
    for (const u of [user1, user2, user3, user4, user5]) {
      await airdrop.connect(u).claimAirdrop();
      expect(await token.balanceOf(u.address)).to.equal(ethers.parseUnits("100", 18));
    }
    expect(await airdrop.totalPublicClaims()).to.equal(5);
    expect(await airdrop.totalRecipients()).to.equal(5);
  });

  // Escenario: claim + campaña al mismo usuario
  it("Usuario con claim público puede recibir campaña admin", async function () {
    const { airdrop, token, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    await airdrop.singleAirdrop(user1.address, ethers.parseUnits("5000", 18));
    const info = await airdrop.getUserAirdropInfo(user1.address);
    expect(info.totalReceived).to.equal(ethers.parseUnits("5100", 18));
    expect(await airdrop.totalRecipients()).to.equal(1); // No duplica
  });

  // Escenario: campaña masiva a muchos usuarios
  it("Campaña a 5 usuarios a la vez", async function () {
    const { airdrop, user1, user2, user3, user4, user5 } = await loadFixture(deployAirdropFull);
    const addrs = [user1.address, user2.address, user3.address, user4.address, user5.address];
    const amts = Array(5).fill(ethers.parseUnits("10000", 18));
    await airdrop.executeAirdrop("Launch Campaign", addrs, amts);
    const stats = await airdrop.getAirdropStats();
    expect(stats.recipients_).to.equal(5);
    expect(stats.campaigns_).to.equal(1);
  });

  // Escenario: cambiar claimAmount y verificar
  it("Cambiar claimAmount afecta nuevos claims", async function () {
    const { airdrop, token, user1, user2 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop(); // 100 DWALL
    await airdrop.setClaimConfig(ethers.parseUnits("200", 18), 250);
    await airdrop.connect(user2).claimAirdrop(); // 200 DWALL
    expect(await token.balanceOf(user1.address)).to.equal(ethers.parseUnits("100", 18));
    expect(await token.balanceOf(user2.address)).to.equal(ethers.parseUnits("200", 18));
  });

  // Escenario: cambiar maxClaims a 2 y verificar límite
  it("maxClaims limita claims públicos", async function () {
    const { airdrop, user1, user2, user3 } = await loadFixture(deployAirdropFull);
    await airdrop.setClaimConfig(ethers.parseUnits("100", 18), 2);
    await airdrop.connect(user1).claimAirdrop();
    await airdrop.connect(user2).claimAirdrop();
    await expect(airdrop.connect(user3).claimAirdrop())
      .to.be.revertedWithCustomError(airdrop, "AirdropSoldOut");
  });

  // Escenario: getPublicClaimStats después de claims
  it("getPublicClaimStats refleja estado real", async function () {
    const { airdrop, user1, user2 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    await airdrop.connect(user2).claimAirdrop();
    const s = await airdrop.getPublicClaimStats();
    expect(s.claimAmount_).to.equal(ethers.parseUnits("100", 18));
    expect(s.totalClaimed_).to.equal(2);
    expect(s.remaining_).to.equal(248);
  });

  // Escenario: withdrawTokens y verificar
  it("withdrawTokens reduce balance del contrato", async function () {
    const { airdrop, token, owner } = await loadFixture(deployAirdropFull);
    const before = await token.balanceOf(await airdrop.getAddress());
    await airdrop.withdrawTokens(ethers.parseUnits("1000000", 18));
    expect(await token.balanceOf(await airdrop.getAddress())).to.equal(before - ethers.parseUnits("1000000", 18));
  });

  // Escenario: burnTokens reduce supply efectivo
  it("burnTokens envía a dead address", async function () {
    const { airdrop, token } = await loadFixture(deployAirdropFull);
    const burnAddr = "0x000000000000000000000000000000000000dEaD";
    await airdrop.burnTokens(ethers.parseUnits("500000", 18));
    expect(await token.balanceOf(burnAddr)).to.equal(ethers.parseUnits("500000", 18));
  });

  // Escenario: claim con contrato pausado
  it("Claim falla cuando pausado", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.pause();
    await expect(airdrop.connect(user1).claimAirdrop())
      .to.be.revertedWithCustomError(airdrop, "EnforcedPause");
  });

  // Escenario: despausar y claim funciona
  it("Despausar permite claim de nuevo", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.pause();
    await airdrop.unpause();
    await airdrop.connect(user1).claimAirdrop();
  });

  // Escenario: singleAirdrop no afecta claim público
  it("singleAirdrop no bloquea claim público posterior", async function () {
    const { airdrop, token, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.singleAirdrop(user1.address, ethers.parseUnits("5000", 18));
    await airdrop.connect(user1).claimAirdrop();
    expect(await token.balanceOf(user1.address)).to.equal(ethers.parseUnits("5100", 18));
  });

  // Escenario: executeAirdrop con 1 recipient
  it("Campaña con 1 solo destinatario", async function () {
    const { airdrop, token, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.executeAirdrop("VIP", [user1.address], [ethers.parseUnits("50000", 18)]);
    expect(await token.balanceOf(user1.address)).to.equal(ethers.parseUnits("50000", 18));
  });

  // Escenario: getCampaignInfo para campaña inexistente
  it("getCampaignInfo para id 0 sin campañas devuelve vacío", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    const c = await airdrop.getCampaignInfo(0);
    expect(c.executed).to.equal(false);
    expect(c.name).to.equal("");
  });

  // Escenario: singleAirdrop con address 0
  it("singleAirdrop a address(0) falla", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    await expect(airdrop.singleAirdrop(ethers.ZeroAddress, 1000))
      .to.be.revertedWithCustomError(airdrop, "InvalidAddress");
  });

  // Escenario: singleAirdrop con amount 0
  it("singleAirdrop con amount 0 falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.singleAirdrop(user1.address, 0))
      .to.be.revertedWithCustomError(airdrop, "InvalidAmount");
  });

  // Escenario: withdrawTokens con amount > balance
  it("withdrawTokens más del balance falla", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    await expect(airdrop.withdrawTokens(ethers.parseUnits("999000000", 18)))
      .to.be.revertedWithCustomError(airdrop, "InsufficientBalance");
  });

  // Escenario: setClaimConfig con maxClaims 0 falla
  it("setClaimConfig con 0 falla", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    await expect(airdrop.setClaimConfig(0, 100))
      .to.be.revertedWithCustomError(airdrop, "InvalidAmount");
    await expect(airdrop.setClaimConfig(100, 0))
      .to.be.revertedWithCustomError(airdrop, "InvalidAmount");
  });

  // No-owner no puede singleAirdrop
  it("No-owner no puede singleAirdrop", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).singleAirdrop(user1.address, 1000))
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });

  // No-owner no puede setClaimConfig
  it("No-owner no puede setClaimConfig", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).setClaimConfig(100, 100))
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });

  // Escenario: múltiples campañas incrementan counter
  it("Múltiples campañas incrementan totalAirdrops", async function () {
    const { airdrop, user1, user2 } = await loadFixture(deployAirdropFull);
    await airdrop.executeAirdrop("C1", [user1.address], [ethers.parseUnits("100", 18)]);
    await airdrop.executeAirdrop("C2", [user2.address], [ethers.parseUnits("200", 18)]);
    expect(await airdrop.totalAirdrops()).to.equal(2);
  });
  // Tests adicionales para cobertura 60+
  it("burnTokens quema correctamente", async function () {
    const { airdrop, token } = await loadFixture(deployAirdropFull);
    const before = await token.balanceOf(await airdrop.getAddress());
    await airdrop.burnTokens(ethers.parseUnits("100", 18));
    const after = await token.balanceOf(await airdrop.getAddress());
    expect(after).to.equal(before - ethers.parseUnits("100", 18));
  });
  it("burnTokens no-owner falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).burnTokens(ethers.parseUnits("100", 18)))
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });
  it("pause bloquea claimAirdrop", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.pause();
    await expect(airdrop.connect(user1).claimAirdrop())
      .to.be.revertedWithCustomError(airdrop, "EnforcedPause");
  });
  it("unpause reactiva claimAirdrop", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.pause();
    await airdrop.unpause();
    await airdrop.connect(user1).claimAirdrop();
    expect(await airdrop.hasClaimedPublic(user1.address)).to.equal(true);
  });
  it("pause no-owner falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).pause())
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });
  it("getAirdropStats retorna datos correctos", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    const stats = await airdrop.getAirdropStats();
    expect(stats[2]).to.equal(1);
  });
  it("getPublicClaimStats retorna configuración", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    const stats = await airdrop.getPublicClaimStats();
    expect(stats[0]).to.equal(ethers.parseUnits("100", 18));
  });
  it("getUserAirdropInfo refleja claim", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    const info = await airdrop.getUserAirdropInfo(user1.address);
    expect(info[2]).to.equal(true); // hasClaimedFree
  });
  it("getCampaignInfo retorna datos de campaña", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.executeAirdrop("TestCamp", [user1.address], [ethers.parseUnits("100", 18)]);
    const info = await airdrop.getCampaignInfo(0);
    expect(info[0]).to.equal("TestCamp");
  });
  it("withdrawTokens no-owner falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).withdrawTokens(ethers.parseUnits("100", 18)))
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });
  it("claimAirdrop segundo intento falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    await expect(airdrop.connect(user1).claimAirdrop())
      .to.be.revertedWithCustomError(airdrop, "AlreadyClaimed");
  });
  it("setClaimConfig actualiza valores correctamente", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    await airdrop.setClaimConfig(200, 500);
    const stats = await airdrop.getPublicClaimStats();
    expect(stats[0]).to.equal(200n);
  });
  // Tests adicionales para cobertura 60+
  it("burnTokens quema correctamente", async function () {
    const { airdrop, token } = await loadFixture(deployAirdropFull);
    const before = await token.balanceOf(await airdrop.getAddress());
    await airdrop.burnTokens(ethers.parseUnits("100", 18));
    const after = await token.balanceOf(await airdrop.getAddress());
    expect(after).to.equal(before - ethers.parseUnits("100", 18));
  });
  it("burnTokens no-owner falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).burnTokens(ethers.parseUnits("100", 18)))
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });
  it("pause bloquea claimAirdrop", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.pause();
    await expect(airdrop.connect(user1).claimAirdrop())
      .to.be.revertedWithCustomError(airdrop, "EnforcedPause");
  });
  it("unpause reactiva claimAirdrop", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.pause();
    await airdrop.unpause();
    await airdrop.connect(user1).claimAirdrop();
    expect(await airdrop.hasClaimedPublic(user1.address)).to.equal(true);
  });
  it("pause no-owner falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).pause())
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });
  it("getAirdropStats retorna datos correctos", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    const stats = await airdrop.getAirdropStats();
    expect(stats[2]).to.equal(1);
  });
  it("getPublicClaimStats retorna configuración", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    const stats = await airdrop.getPublicClaimStats();
    expect(stats[0]).to.equal(ethers.parseUnits("100", 18));
  });
  it("getUserAirdropInfo refleja claim", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    const info = await airdrop.getUserAirdropInfo(user1.address);
    expect(info[2]).to.equal(true); // hasClaimedFree
  });
  it("getCampaignInfo retorna datos de campaña", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.executeAirdrop("TestCamp", [user1.address], [ethers.parseUnits("100", 18)]);
    const info = await airdrop.getCampaignInfo(0);
    expect(info[0]).to.equal("TestCamp");
  });
  it("withdrawTokens no-owner falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await expect(airdrop.connect(user1).withdrawTokens(ethers.parseUnits("100", 18)))
      .to.be.revertedWithCustomError(airdrop, "OwnableUnauthorizedAccount");
  });
  it("claimAirdrop segundo intento falla", async function () {
    const { airdrop, user1 } = await loadFixture(deployAirdropFull);
    await airdrop.connect(user1).claimAirdrop();
    await expect(airdrop.connect(user1).claimAirdrop())
      .to.be.revertedWithCustomError(airdrop, "AlreadyClaimed");
  });
  it("setClaimConfig actualiza valores correctamente", async function () {
    const { airdrop } = await loadFixture(deployAirdropFull);
    await airdrop.setClaimConfig(200, 500);
    const stats = await airdrop.getPublicClaimStats();
    expect(stats[0]).to.equal(200n);
  });

  // Tests branch coverage - transfer failures
  describe("Branch coverage - transfer failures", function () {
    async function deployAirdropFailToken() {
      const [owner, user1, user2] = await ethers.getSigners();
      const FailToken = await ethers.getContractFactory("MockFailToken");
      const token = await FailToken.deploy();
      const Airdrop = await ethers.getContractFactory("DiamondWallAirdrop");
      const airdrop = await Airdrop.deploy(await token.getAddress());
      await token.transfer(await airdrop.getAddress(), ethers.parseUnits("10000", 18));
      return { airdrop, token, owner, user1, user2 };
    }
    it("claimAirdrop falla si transfer retorna false", async function () {
      const { airdrop, token, user1 } = await deployAirdropFailToken();
      await token.setShouldFail(true);
      await expect(airdrop.connect(user1).claimAirdrop())
        .to.be.revertedWithCustomError(airdrop, "TransferFailed");
    });
    it("claimAirdrop falla si balance insuficiente", async function () {
      const { airdrop, token, user1 } = await deployAirdropFailToken();
      await token.transfer(ethers.ZeroAddress === ethers.ZeroAddress ? user1.address : user1.address, 0);
      // Vaciar el airdrop
      const bal = await token.balanceOf(await airdrop.getAddress());
      await airdrop.withdrawTokens(bal);
      await expect(airdrop.connect(user1).claimAirdrop())
        .to.be.revertedWithCustomError(airdrop, "InsufficientBalance");
    });
    it("executeAirdrop falla si transfer retorna false", async function () {
      const { airdrop, token, user1 } = await deployAirdropFailToken();
      await token.setShouldFail(true);
      await expect(airdrop.executeAirdrop("test", [user1.address], [ethers.parseUnits("100", 18)]))
        .to.be.revertedWithCustomError(airdrop, "TransferFailed");
    });
    it("executeAirdrop receptor ya recibió no incrementa totalRecipients", async function () {
      const { airdrop, token, user1 } = await deployAirdropFailToken();
      await airdrop.executeAirdrop("C1", [user1.address], [ethers.parseUnits("100", 18)]);
      await airdrop.executeAirdrop("C2", [user1.address], [ethers.parseUnits("100", 18)]);
      const stats = await airdrop.getAirdropStats();
      expect(stats[2]).to.equal(1); // totalRecipients no duplica
    });
    it("singleAirdrop falla si transfer retorna false", async function () {
      const { airdrop, token, user1 } = await deployAirdropFailToken();
      await token.setShouldFail(true);
      await expect(airdrop.singleAirdrop(user1.address, ethers.parseUnits("100", 18)))
        .to.be.revertedWithCustomError(airdrop, "TransferFailed");
    });
    it("singleAirdrop falla si balance insuficiente", async function () {
      const { airdrop, token, user1 } = await deployAirdropFailToken();
      const bal = await token.balanceOf(await airdrop.getAddress());
      await airdrop.withdrawTokens(bal);
      await expect(airdrop.singleAirdrop(user1.address, ethers.parseUnits("100", 18)))
        .to.be.revertedWithCustomError(airdrop, "InsufficientBalance");
    });
    it("withdrawTokens falla si transfer retorna false", async function () {
      const { airdrop, token } = await deployAirdropFailToken();
      await token.setShouldFail(true);
      await expect(airdrop.withdrawTokens(ethers.parseUnits("100", 18)))
        .to.be.revertedWithCustomError(airdrop, "TransferFailed");
    });
    it("burnTokens falla si balance insuficiente", async function () {
      const { airdrop } = await deployAirdropFailToken();
      await expect(airdrop.burnTokens(ethers.parseUnits("999999", 18)))
        .to.be.revertedWithCustomError(airdrop, "InsufficientBalance");
    });
    it("burnTokens falla si transfer retorna false", async function () {
      const { airdrop, token } = await deployAirdropFailToken();
      await token.setShouldFail(true);
      await expect(airdrop.burnTokens(ethers.parseUnits("100", 18)))
        .to.be.revertedWithCustomError(airdrop, "TransferFailed");
    });
  });
});
