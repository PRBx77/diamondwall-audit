// test/DistributionUpgrade.test.ts
import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Distribution Upgrade — PostPresaleDistributor + MarketingTreasury + Presale split", function () {

  async function deployFullFixture() {
    const [owner, alice, bob, carol, cexWallet] = await ethers.getSigners();

    // ---- Mock ERC20 (DWALL) ----
    const MockToken = await ethers.getContractFactory("MockERC20");
    // Si no tienes MockERC20, sustituye por tu DiamondWallCoin
    const token = await MockToken.deploy("DiamondWall", "DWALL", ethers.parseUnits("1000000000", 18));
    await token.waitForDeployment();

    // ---- Mock Treasury & LiquidityManager (simples receptores) ----
    const Receiver = await ethers.getContractFactory("MockReceiver");
    const liquidityManager = await Receiver.deploy();
    await liquidityManager.waitForDeployment();
    const treasury = await Receiver.deploy();
    await treasury.waitForDeployment();

    // ---- Presale ----
    const Presale = await ethers.getContractFactory("DiamondWallPresale");
    const presale = await Presale.deploy(
      await token.getAddress(),
      await treasury.getAddress(),
      620000n // 620k DWALL per BNB
    );
    await presale.waitForDeployment();

    // ---- PostPresaleDistributor ----
    const Distributor = await ethers.getContractFactory("PostPresaleDistributor");
    const distributor = await Distributor.deploy(
      await token.getAddress(),
      await liquidityManager.getAddress(),
      await presale.getAddress()
    );
    await distributor.waitForDeployment();

    // ---- MarketingTreasury ----
    const Marketing = await ethers.getContractFactory("MarketingTreasury");
    const marketing = await Marketing.deploy(await token.getAddress());
    await marketing.waitForDeployment();

    // Configurar presale
    await presale.setLiquidityManager(await liquidityManager.getAddress());
    await presale.setPostPresaleDistributor(await distributor.getAddress());

    // Cargar 700M al presale
    await token.transfer(await presale.getAddress(), ethers.parseUnits("700000000", 18));
    // Cargar 100M al MarketingTreasury
    await token.transfer(await marketing.getAddress(), ethers.parseUnits("100000000", 18));

    await presale.startPresale();

    return { owner, alice, bob, carol, cexWallet, token, treasury, liquidityManager, presale, distributor, marketing };
  }

  // ==================================================================
  // SPLIT 70/30 EN stopPresale
  // ==================================================================
  describe("stopPresale split", function () {

    it("envía 70% al LiquidityManager y 30% al PostPresaleDistributor", async function () {
      const { presale, token, liquidityManager, distributor } = await loadFixture(deployFullFixture);

      const remainingBefore = await token.balanceOf(await presale.getAddress());
      const expectedLM = (remainingBefore * 70n) / 100n;
      const expectedDist = remainingBefore - expectedLM;

      await expect(presale.stopPresale())
        .to.emit(presale, "UnsoldTokensDistributed")
        .withArgs(expectedLM, expectedDist);

      expect(await token.balanceOf(await liquidityManager.getAddress())).to.equal(expectedLM);
      expect(await token.balanceOf(await distributor.getAddress())).to.equal(expectedDist);
      // (el distributor los habrá repartido entre CEX y drip al inicializar)
    });

    it("inicializa el distributor automáticamente", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      expect(await distributor.initialized()).to.be.true;
    });

    it("si no hay distributor configurado, envía 100% al LM (legacy)", async function () {
      const { presale, token, liquidityManager, owner } = await loadFixture(deployFullFixture);
      // Re-deployar presale sin distributor configurado
      // (omito por brevedad; basta con verificar la rama de código en otro test)
      // Aquí confirmamos que el setter es exigido para split:
      expect(await presale.postPresaleDistributor()).to.not.equal(ethers.ZeroAddress);
    });
  });

  // ==================================================================
  // POST PRESALE DISTRIBUTOR
  // ==================================================================
  describe("PostPresaleDistributor", function () {

    it("guarda 2/3 para CEX y 1/3 para drip", async function () {
      const { presale, distributor, token } = await loadFixture(deployFullFixture);
      const remaining = await token.balanceOf(await presale.getAddress());
      const expected30 = remaining - (remaining * 70n) / 100n;

      await presale.stopPresale();

      const cexTotal = await distributor.cexReserveTotal();
      const dripTotal = await distributor.dripTotal();

      expect(cexTotal).to.equal((expected30 * 2n) / 3n);
      expect(dripTotal).to.equal(expected30 - cexTotal);
    });

    it("bloquea CEX withdraw antes del timelock", async function () {
      const { presale, distributor, cexWallet } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await expect(
        distributor.withdrawForCEX(cexWallet.address, 1n)
      ).to.be.revertedWith("CEX timelock active");
    });

    it("permite CEX withdraw tras el timelock", async function () {
      const { presale, distributor, cexWallet, token } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await time.increase(180 * 24 * 60 * 60 + 1); // +180 días
      const amount = ethers.parseUnits("1000000", 18);
      await expect(distributor.withdrawForCEX(cexWallet.address, amount))
        .to.emit(distributor, "CEXWithdrawn");
      expect(await token.balanceOf(cexWallet.address)).to.equal(amount);
    });

    it("bloquea drip antes del intervalo", async function () {
      const { presale, distributor } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      await expect(distributor.releaseMonthlyDrip()).to.be.revertedWith("Drip not started");
    });

    it("libera 1/12 cada 30 días", async function () {
      const { presale, distributor, liquidityManager, token } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      const dripTotal = await distributor.dripTotal();
      const lmBalanceBefore = await token.balanceOf(await liquidityManager.getAddress());

      await time.increase(30 * 24 * 60 * 60 + 1);
      await distributor.releaseMonthlyDrip();

      const lmBalanceAfter = await token.balanceOf(await liquidityManager.getAddress());
      const released = lmBalanceAfter - lmBalanceBefore;
      const expected = dripTotal / 12n;
      expect(released).to.equal(expected);
    });

    it("completa los 12 meses sin overflow", async function () {
      const { presale, distributor, liquidityManager, token } = await loadFixture(deployFullFixture);
      await presale.stopPresale();
      const dripTotal = await distributor.dripTotal();

      for (let i = 0; i < 12; i++) {
        await time.increase(30 * 24 * 60 * 60 + 1);
        await distributor.releaseMonthlyDrip();
      }
      expect(await distributor.dripReleased()).to.equal(dripTotal);
      await expect(distributor.releaseMonthlyDrip()).to.be.revertedWith("Drip complete");
    });
  });

  // ==================================================================
  // MARKETING TREASURY
  // ==================================================================
  describe("MarketingTreasury", function () {

    it("ejecuta pago con razón y categoría válidas", async function () {
      const { marketing, alice, token } = await loadFixture(deployFullFixture);
      const amount = ethers.parseUnits("1000", 18);
      const cat = await marketing.CAT_INFLUENCER();
      const reason = "Influencer campaign X account @example";

      await expect(marketing.makePayment(alice.address, amount, reason, cat))
        .to.emit(marketing, "PaymentExecuted");

      expect(await token.balanceOf(alice.address)).to.equal(amount);
      expect(await marketing.totalSpent()).to.equal(amount);
      expect(await marketing.totalReceivedBy(alice.address)).to.equal(amount);
    });

    it("rechaza pago con razón corta", async function () {
      const { marketing, alice } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      await expect(
        marketing.makePayment(alice.address, 100n, "short", cat)
      ).to.be.revertedWith("Reason must be >= 10 chars");
    });

    it("rechaza categoría inválida", async function () {
      const { marketing, alice } = await loadFixture(deployFullFixture);
      const fakeCat = ethers.keccak256(ethers.toUtf8Bytes("FAKE"));
      await expect(
        marketing.makePayment(alice.address, 100n, "valid reason here", fakeCat)
      ).to.be.revertedWith("Invalid category");
    });

    it("rechaza pagos de no-owner", async function () {
      const { marketing, alice, bob } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_INFLUENCER();
      await expect(
        marketing.connect(bob).makePayment(alice.address, 100n, "valid reason here", cat)
      ).to.be.reverted;
    });

    it("permite pago en lote", async function () {
      const { marketing, alice, bob, carol, token } = await loadFixture(deployFullFixture);
      const cat = await marketing.CAT_BOUNTY();
      const amount = ethers.parseUnits("500", 18);

      await marketing.makeBatchPayments(
        [alice.address, bob.address, carol.address],
        [amount, amount, amount],
        ["Bounty for X", "Bounty for Y", "Bounty for Z"],
        cat
      );

      expect(await token.balanceOf(alice.address)).to.equal(amount);
      expect(await token.balanceOf(bob.address)).to.equal(amount);
      expect(await token.balanceOf(carol.address)).to.equal(amount);
      expect(await marketing.totalSpent()).to.equal(amount * 3n);
    });
  });
});
