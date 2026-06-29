// test/DistributionUpgrade.extended.test.ts
// 30+ tests adicionales para cubrir edge cases de los nuevos contratos.
import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Distribution Upgrade — Extended Coverage (30+ tests)", function () {

  async function deployFullFixture() {
    const [owner, alice, bob, carol, dave, eve, cex1, cex2] = await ethers.getSigners();

    const MockToken = await ethers.getContractFactory("MockERC20");
    const token = await MockToken.deploy("DiamondWall", "DWALL", ethers.parseUnits("1000000000", 18));
    await token.waitForDeployment();

    const Receiver = await ethers.getContractFactory("MockReceiver");
    const liquidityManager = await Receiver.deploy();
    const treasury = await Receiver.deploy();
    await liquidityManager.waitForDeployment();
    await treasury.waitForDeployment();

    const Presale = await ethers.getContractFactory("DiamondWallPresale");
    const presale = await Presale.deploy(
      await token.getAddress(),
      await treasury.getAddress(),
      620000n
    );
    await presale.waitForDeployment();

    const Distributor = await ethers.getContractFactory("PostPresaleDistributor");
    const distributor = await Distributor.deploy(
      await token.getAddress(),
      await liquidityManager.getAddress(),
      await presale.getAddress()
    );
    await distributor.waitForDeployment();

    const Marketing = await ethers.getContractFactory("MarketingTreasury");
    const marketing = await Marketing.deploy(await token.getAddress());
    await marketing.waitForDeployment();

    await presale.setLiquidityManager(await liquidityManager.getAddress());
    await presale.setPostPresaleDistributor(await distributor.getAddress());

    await token.transfer(await presale.getAddress(), ethers.parseUnits("700000000", 18));
    await token.transfer(await marketing.getAddress(), ethers.parseUnits("100000000", 18));

    await presale.startPresale();

    return { owner, alice, bob, carol, dave, eve, cex1, cex2, token, treasury, liquidityManager, presale, distributor, marketing };
  }

  // ==================================================================
  // POSTPRESALEDISTRIBUTOR — CONSTRUCTOR + INITIALIZE (6 tests)
  // ==================================================================
  describe("PostPresaleDistributor — constructor & initialize", function () {

    it("[01] constructor revierte con token = address(0)", async function () {
      const Distributor = await ethers.getContractFactory("PostPresaleDistributor");
      await expect(
        Distributor.deploy(ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress)
      ).to.be.revertedWith("Zero address");
    });

    it("[02] constructor revierte con liquidityManager = address(0)", async function () {
      const { token, presale } = await loadFixture(deployFullFixture);
      const Distributor = await ethers.getContractFactory("PostPresaleDistributor");
      await expect(
        Distributor.deploy(await token.getAddress(), ethers.ZeroAddress, await presale.getAddress())
      ).to.be.revertedWith("Zero address");
    });

    it("[03] constructor revierte con presale = address(0)", async function () {
      const { token, liquidityManager } = await loadFixture(deployFullFixture);
      const Distributor = await ethers.getContractFactory("PostPresaleDistributor");
      await expect(
        Distributor.deploy(await token.getAddress(), await liquidityManager.getAddress(), ethers.ZeroAddress)
      ).to.be.revertedWith("Zero address");
    });

    it("[04] initialize() no puede llamarse dos veces", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale(); // ya inicializa
      await expect(distributor.initialize()).to.be.revertedWith("Already initialized");
    });

    it("[05] initialize() rechaza caller no autorizado", async function () {
      const { distributor, alice } = await loadFixture(deployFullFixture);
      await expect(distributor.connect(alice).initialize()).to.be.revertedWith("Unauthorized");
    });

    it("[06] initialize() revierte si no hay tokens", async function () {
      // Desplegar distributor nuevo sin tokens
      const { token, liquidityManager, presale, owner } = await loadFixture(deployFullFixture);
      const Distributor = await ethers.getContractFactory("PostPresaleDistributor");
      const empty = await Distributor.deploy(await token.getAddress(), await liquidityManager.getAddress(), await presale.getAddress());
      await expect(empty.connect(owner).initialize()).to.be.revertedWith("No tokens received");
    });
  });

  // ==================================================================
  // POSTPRESALEDISTRIBUTOR — CEX WITHDRAWAL (6 tests)
  // ==================================================================
  describe("PostPresaleDistributor — CEX withdrawal", function () {

    it("[07] withdrawForCEX revierte con wallet zero", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(180 * 24 * 60 * 60 + 1);
      await expect(distributor.withdrawForCEX(ethers.ZeroAddress, 1n)).to.be.revertedWith("Invalid wallet");
    });

    it("[08] withdrawForCEX revierte con amount zero", async function () {
      const { presale, distributor, cex1 } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(180 * 24 * 60 * 60 + 1);
      await expect(distributor.withdrawForCEX(cex1.address, 0n)).to.be.revertedWith("Zero amount");
    });

    it("[09] withdrawForCEX revierte si excede la reserva", async function () {
      const { presale, distributor, cex1 } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(180 * 24 * 60 * 60 + 1);
      const reserve = await distributor.cexReserveTotal();
      await expect(distributor.withdrawForCEX(cex1.address, reserve + 1n)).to.be.revertedWith("Exceeds CEX reserve");
    });

    it("[10] withdrawForCEX rechaza no-owner", async function () {
      const { presale, distributor, alice, cex1 } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(180 * 24 * 60 * 60 + 1);
      await expect(distributor.connect(alice).withdrawForCEX(cex1.address, 1n)).to.be.reverted;
    });

    it("[11] soporta múltiples retiradas a distintos CEX", async function () {
      const { presale, distributor, cex1, cex2, token } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(180 * 24 * 60 * 60 + 1);
      const amount1 = ethers.parseUnits("1000000", 18);
      const amount2 = ethers.parseUnits("500000", 18);
      await distributor.withdrawForCEX(cex1.address, amount1);
      await distributor.withdrawForCEX(cex2.address, amount2);
      expect(await token.balanceOf(cex1.address)).to.equal(amount1);
      expect(await token.balanceOf(cex2.address)).to.equal(amount2);
      expect(await distributor.cexWithdrawn()).to.equal(amount1 + amount2);
    });

    it("[12] cexUnlockTime = block.timestamp + 180 días tras initialize", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      const tx = await presale.stopPresale();
      const block = await ethers.provider.getBlock(tx.blockNumber!);
      const unlockTime = await distributor.cexUnlockTime();
      expect(unlockTime).to.equal(BigInt(block!.timestamp) + 180n * 24n * 60n * 60n);
    });
  });

  // ==================================================================
  // POSTPRESALEDISTRIBUTOR — DRIP RELEASE (4 tests)
  // ==================================================================
  describe("PostPresaleDistributor — drip release", function () {

    it("[13] releaseMonthlyDrip revierte si no inicializado", async function () {
      const { token, liquidityManager, presale } = await loadFixture(deployFullFixture);
      const Distributor = await ethers.getContractFactory("PostPresaleDistributor");
      const fresh = await Distributor.deploy(await token.getAddress(), await liquidityManager.getAddress(), await presale.getAddress());
      await expect(fresh.releaseMonthlyDrip()).to.be.revertedWith("Not initialized");
    });

    it("[14] releaseMonthlyDrip emite DripReleased", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(30 * 24 * 60 * 60 + 1);
      await expect(distributor.releaseMonthlyDrip()).to.emit(distributor, "DripReleased");
    });

    it("[15] releaseMonthlyDrip revierte si demasiado pronto entre liberaciones", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(30 * 24 * 60 * 60 + 1);
      await distributor.releaseMonthlyDrip();
      await expect(distributor.releaseMonthlyDrip()).to.be.revertedWith("Too early");
    });

    it("[16] dripStartTime = block.timestamp + 30 días", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      const tx = await presale.stopPresale();
      const block = await ethers.provider.getBlock(tx.blockNumber!);
      const dripStart = await distributor.dripStartTime();
      expect(dripStart).to.equal(BigInt(block!.timestamp) + 30n * 24n * 60n * 60n);
    });
  });

  // ==================================================================
  // POSTPRESALEDISTRIBUTOR — VIEW FUNCTIONS (2 tests)
  // ==================================================================
  describe("PostPresaleDistributor — view functions", function () {

    it("[17] getCEXReserveStatus refleja correctamente locked/unlocked", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale();

      let status = await distributor.getCEXReserveStatus();
      expect(status.isLocked).to.be.true;
      expect(status.available).to.equal(0);

      await time.increase(180 * 24 * 60 * 60 + 1);
      status = await distributor.getCEXReserveStatus();
      expect(status.isLocked).to.be.false;
      expect(status.available).to.equal(status.total);
    });

    it("[18] getDripStatus devuelve valores correctos iniciales", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      const status = await distributor.getDripStatus();
      const total = await distributor.dripTotal();
      expect(status.total).to.equal(total);
      expect(status.released).to.equal(0);
      expect(status.remaining).to.equal(total);
      expect(status.installmentSize).to.equal(total / 12n);
    });
  });

  // ==================================================================
  // MARKETINGTREASURY — CONSTRUCTOR + EDGE CASES (5 tests)
  // ==================================================================
  describe("MarketingTreasury — constructor & validations", function () {

    it("[19] constructor revierte con token = address(0)", async function () {
      const Marketing = await ethers.getContractFactory("MarketingTreasury");
      await expect(Marketing.deploy(ethers.ZeroAddress)).to.be.revertedWith("Zero token address");
    });

    it("[20] makePayment revierte con recipient = address(0)", async function () {
      const { marketing } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      await expect(
        marketing.makePayment(ethers.ZeroAddress, 100n, "valid reason here", cat)
      ).to.be.revertedWith("Invalid recipient");
    });

    it("[21] makePayment revierte con amount zero", async function () {
      const { marketing, alice } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      await expect(
        marketing.makePayment(alice.address, 0n, "valid reason here", cat)
      ).to.be.revertedWith("Zero amount");
    });

    it("[22] makePayment revierte con balance insuficiente", async function () {
      const { marketing, alice } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      const huge = ethers.parseUnits("200000000", 18); // > 100M en treasury
      await expect(
        marketing.makePayment(alice.address, huge, "valid reason here", cat)
      ).to.be.revertedWith("Insufficient balance");
    });

    it("[23] todas las categorías válidas se aceptan", async function () {
      const { marketing, alice } = await loadFixture(deployFullFixture);
      const amount = ethers.parseUnits("100", 18);
      const cats = [
        await marketing.CAT_INFLUENCER(),
        await marketing.CAT_LISTING(),
        await marketing.CAT_AUDIT(),
        await marketing.CAT_BOUNTY(),
        await marketing.CAT_OPERATIONS(),
        await marketing.CAT_OTHER(),
      ];
      for (const cat of cats) {
        await marketing.makePayment(alice.address, amount, "valid reason here for cat", cat);
      }
      expect(await marketing.totalSpent()).to.equal(amount * 6n);
    });
  });

  // ==================================================================
  // MARKETINGTREASURY — TRACKING + VIEWS (5 tests)
  // ==================================================================
  describe("MarketingTreasury — tracking & views", function () {

    it("[24] getPaymentCount se incrementa correctamente", async function () {
      const { marketing, alice, bob } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      expect(await marketing.getPaymentCount()).to.equal(0);
      await marketing.makePayment(alice.address, 100n, "first payment xx", cat);
      expect(await marketing.getPaymentCount()).to.equal(1);
      await marketing.makePayment(bob.address, 200n, "second payment x", cat);
      expect(await marketing.getPaymentCount()).to.equal(2);
    });

    it("[25] getRecentPayments devuelve orden inverso", async function () {
      const { marketing, alice, bob, carol } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      await marketing.makePayment(alice.address, 100n, "payment for alice", cat);
      await marketing.makePayment(bob.address, 200n, "payment for bob xx", cat);
      await marketing.makePayment(carol.address, 300n, "payment for carol", cat);

      const recent = await marketing.getRecentPayments(3);
      expect(recent[0].recipient).to.equal(carol.address);
      expect(recent[1].recipient).to.equal(bob.address);
      expect(recent[2].recipient).to.equal(alice.address);
    });

    it("[26] totalSpentByCategory rastrea por categoría", async function () {
      const { marketing, alice } = await loadFixture(deployFullFixture);
      const catA = await marketing.CAT_INFLUENCER();
      const catB = await marketing.CAT_AUDIT();
      await marketing.makePayment(alice.address, 100n, "influencer payment x", catA);
      await marketing.makePayment(alice.address, 500n, "audit payment for x", catB);
      expect(await marketing.totalSpentByCategory(catA)).to.equal(100n);
      expect(await marketing.totalSpentByCategory(catB)).to.equal(500n);
    });

    it("[27] getTreasuryStats devuelve valores correctos", async function () {
      const { marketing, alice } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      await marketing.makePayment(alice.address, 1000n, "stats test payment", cat);
      const stats = await marketing.getTreasuryStats();
      expect(stats.totalSpentSoFar).to.equal(1000n);
      expect(stats.totalPaymentsCount).to.equal(1);
      expect(stats.currentBalance).to.equal(ethers.parseUnits("100000000", 18) - 1000n);
    });

    it("[28] makeBatchPayments rechaza arrays con longitud distinta", async function () {
      const { marketing, alice, bob } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_BOUNTY();
      await expect(
        marketing.makeBatchPayments(
          [alice.address, bob.address],
          [100n],
          ["valid reason here"],
          cat
        )
      ).to.be.revertedWith("Length mismatch");
    });
  });

  // ==================================================================
  // PRESALE — SETTERS + EVENTS (4 tests)
  // ==================================================================
  describe("Presale — setters & events", function () {

    it("[29] setPostPresaleDistributor rechaza zero address", async function () {
      const { presale } = await loadFixture(deployFullFixture);
      await expect(
        presale.setPostPresaleDistributor(ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(presale, "InvalidAddress");
    });

    it("[30] setPostPresaleDistributor rechaza no-owner", async function () {
      const { presale, alice, distributor } = await loadFixture(deployFullFixture);
      await expect(
        presale.connect(alice).setPostPresaleDistributor(await distributor.getAddress())
      ).to.be.reverted;
    });

    it("[31] setPostPresaleDistributor emite PostPresaleDistributorUpdated", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await expect(presale.setPostPresaleDistributor(await distributor.getAddress()))
        .to.emit(presale, "PostPresaleDistributorUpdated")
        .withArgs(await distributor.getAddress());
    });

    it("[32] constantes LIQUIDITY_SHARE + DISTRIBUTOR_SHARE = 100", async function () {
      const { presale } = await loadFixture(deployFullFixture);
      const lm = await presale.LIQUIDITY_SHARE();
      const dist = await presale.DISTRIBUTOR_SHARE();
      expect(lm + dist).to.equal(100n);
      expect(lm).to.equal(70n);
      expect(dist).to.equal(30n);
    });
  });
});
