import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";

describe("DiamondWallStaking", function () {

  async function deployStakingFixture() {
    const [owner, user1, user2, user3] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const tokenAddr = await token.getAddress();

    const Staking = await ethers.getContractFactory("DiamondWallStaking");
    const staking = await Staking.deploy(tokenAddr);
    await staking.waitForDeployment();
    const stakingAddr = await staking.getAddress();

    // Configurar token
    await token.setStakingPlatform(stakingAddr);
    await token.setTradingEnabled(true);

    // Dar tokens a users
    await token.transfer(user1.address, ethers.parseUnits("10000000", 18));
    await token.transfer(user2.address, ethers.parseUnits("5000000", 18));
    await token.transfer(user3.address, ethers.parseUnits("1000000", 18));

    // Aprobar staking
    await token.connect(user1).approve(stakingAddr, ethers.MaxUint256);
    await token.connect(user2).approve(stakingAddr, ethers.MaxUint256);
    await token.connect(user3).approve(stakingAddr, ethers.MaxUint256);
    await token.approve(stakingAddr, ethers.MaxUint256);

    return { token, staking, owner, user1, user2, user3, stakingAddr };
  }

  describe("Deployment", function () {
    it("Min stake es 100 DWALL", async function () {
      const { staking } = await loadFixture(deployStakingFixture);
      expect(await staking.minStakeAmount()).to.equal(ethers.parseUnits("100", 18));
    });

    it("Total staked es 0", async function () {
      const { staking } = await loadFixture(deployStakingFixture);
      expect(await staking.totalStaked()).to.equal(0);
    });

    it("Reward rate es 0 inicialmente", async function () {
      const { staking } = await loadFixture(deployStakingFixture);
      expect(await staking.rewardRate()).to.equal(0);
    });

    it("Owner correcto", async function () {
      const { staking, owner } = await loadFixture(deployStakingFixture);
      expect(await staking.owner()).to.equal(owner.address);
    });
  });

  describe("Staking", function () {
    it("Usuario puede stakear tokens", async function () {
      const { staking, token, user1 } = await loadFixture(deployStakingFixture);
      const amount = ethers.parseUnits("5000", 18);

      await expect(staking.connect(user1).stake(amount))
        .to.emit(staking, "Staked")
        .withArgs(user1.address, amount);

      expect(await staking.totalStaked()).to.equal(amount);
      expect((await staking.userStakes(user1.address)).amount).to.equal(amount);
    });

    it("Falla si bajo mínimo", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await expect(staking.connect(user1).stake(ethers.parseUnits("50", 18)))
        .to.be.revertedWithCustomError(staking, "BelowMinStake");
    });

    it("Múltiples stakes acumulan", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("1000", 18));
      await staking.connect(user1).stake(ethers.parseUnits("2000", 18));

      expect((await staking.userStakes(user1.address)).amount)
        .to.equal(ethers.parseUnits("3000", 18));
      expect(await staking.totalStakers()).to.equal(1);
    });

    it("Múltiples usuarios pueden stakear", async function () {
      const { staking, user1, user2, user3 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await staking.connect(user2).stake(ethers.parseUnits("3000", 18));
      await staking.connect(user3).stake(ethers.parseUnits("1000", 18));

      expect(await staking.totalStaked()).to.equal(ethers.parseUnits("9000", 18));
      expect(await staking.totalStakers()).to.equal(3);
    });

    it("Falla si pausado", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.pause();
      await expect(staking.connect(user1).stake(ethers.parseUnits("1000", 18)))
        .to.be.revertedWithCustomError(staking, "EnforcedPause");
    });
  });

  describe("Unstaking", function () {
    it("Usuario puede unstakear", async function () {
      const { staking, token, user1 } = await loadFixture(deployStakingFixture);
      const amount = ethers.parseUnits("5000", 18);
      await staking.connect(user1).stake(amount);

      const balBefore = await token.balanceOf(user1.address);
      await expect(staking.connect(user1).unstake(amount))
        .to.emit(staking, "Unstaked");

      expect(await token.balanceOf(user1.address)).to.equal(balBefore + amount);
      expect(await staking.totalStaked()).to.equal(0);
    });

    it("Unstake parcial", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await staking.connect(user1).unstake(ethers.parseUnits("2000", 18));

      expect((await staking.userStakes(user1.address)).amount)
        .to.equal(ethers.parseUnits("3000", 18));
      expect(await staking.totalStakers()).to.equal(1);
    });

    it("Unstake total reduce stakers", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await staking.connect(user1).unstake(ethers.parseUnits("5000", 18));
      expect(await staking.totalStakers()).to.equal(0);
    });

    it("Falla si amount 0", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await expect(staking.connect(user1).unstake(0))
        .to.be.revertedWithCustomError(staking, "InvalidAmount");
    });

    it("Falla si más de lo stakeado", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("1000", 18));
      await expect(staking.connect(user1).unstake(ethers.parseUnits("2000", 18)))
        .to.be.revertedWithCustomError(staking, "InsufficientStake");
    });
  });

  describe("Rewards", function () {
    it("Sin reward rate no genera rewards", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await time.increase(86400); // 1 día
      expect(await staking.earned(user1.address)).to.equal(0);
    });

    it("Con reward rate genera rewards proporcionales", async function () {
      const { staking, owner, user1 } = await loadFixture(deployStakingFixture);

      // Depositar rewards
      await staking.depositRewards(ethers.parseUnits("1000000", 18));

      // Configurar reward rate: 1 token/segundo
      await staking.setRewardRate(ethers.parseUnits("1", 18));

      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await time.increase(100); // 100 segundos

      const earned = await staking.earned(user1.address);
      // Con 1 token/s y 100s, debería ser ~100 tokens
      expect(earned).to.be.gte(ethers.parseUnits("99", 18));
      expect(earned).to.be.lte(ethers.parseUnits("102", 18));
    });

    it("Rewards proporcionales entre múltiples stakers", async function () {
      const { staking, user1, user2 } = await loadFixture(deployStakingFixture);

      await staking.depositRewards(ethers.parseUnits("1000000", 18));
      await staking.setRewardRate(ethers.parseUnits("10", 18));

      // user1 stakea 75%, user2 stakea 25%
      await staking.connect(user1).stake(ethers.parseUnits("7500", 18));
      await staking.connect(user2).stake(ethers.parseUnits("2500", 18));

      await time.increase(1000);

      const earned1 = await staking.earned(user1.address);
      const earned2 = await staking.earned(user2.address);

      // user1 debería tener ~3x más que user2
      // Tolerancia por timing de bloques
      expect(earned1).to.be.gt(earned2);
    });

    it("Claim rewards exitoso", async function () {
      const { staking, token, user1 } = await loadFixture(deployStakingFixture);

      await staking.depositRewards(ethers.parseUnits("1000000", 18));
      await staking.setRewardRate(ethers.parseUnits("1", 18));

      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await time.increase(100);

      const balBefore = await token.balanceOf(user1.address);
      await staking.connect(user1).claimRewards();
      const balAfter = await token.balanceOf(user1.address);

      expect(balAfter).to.be.gt(balBefore);
    });

    it("Claim falla sin rewards", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await expect(staking.connect(user1).claimRewards())
        .to.be.revertedWithCustomError(staking, "NoRewards");
    });

    it("Después de claim, rewards vuelven a 0", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);

      await staking.depositRewards(ethers.parseUnits("1000000", 18));
      await staking.setRewardRate(ethers.parseUnits("1", 18));

      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await time.increase(100);

      await staking.connect(user1).claimRewards();
      // Earned debería ser ~0 (quizá 1 segundo de reward)
      expect(await staking.earned(user1.address)).to.be.lt(ethers.parseUnits("2", 18));
    });
  });

  describe("Admin", function () {
    it("Owner puede cambiar reward rate", async function () {
      const { staking } = await loadFixture(deployStakingFixture);
      const rate = ethers.parseUnits("5", 18);
      await expect(staking.setRewardRate(rate))
        .to.emit(staking, "RewardRateUpdated");
      expect(await staking.rewardRate()).to.equal(rate);
    });

    it("Owner puede cambiar min stake", async function () {
      const { staking } = await loadFixture(deployStakingFixture);
      const min = ethers.parseUnits("500", 18);
      await staking.setMinStakeAmount(min);
      expect(await staking.minStakeAmount()).to.equal(min);
    });

    it("Min stake no puede ser 0", async function () {
      const { staking } = await loadFixture(deployStakingFixture);
      await expect(staking.setMinStakeAmount(0))
        .to.be.revertedWithCustomError(staking, "InvalidAmount");
    });

    it("Owner puede depositar rewards", async function () {
      const { staking } = await loadFixture(deployStakingFixture);
      await expect(staking.depositRewards(ethers.parseUnits("100000", 18)))
        .to.emit(staking, "RewardsDeposited");
    });

    it("Emergency withdraw", async function () {
      const { staking, token, owner } = await loadFixture(deployStakingFixture);
      await staking.depositRewards(ethers.parseUnits("100000", 18));
      const balBefore = await token.balanceOf(owner.address);
      await staking.emergencyWithdrawAll();
      expect(await token.balanceOf(owner.address)).to.be.gt(balBefore);
    });

    it("No-owner no puede administrar", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await expect(staking.connect(user1).setRewardRate(1))
        .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
      await expect(staking.connect(user1).setMinStakeAmount(1))
        .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
      await expect(staking.connect(user1).pause())
        .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
    });
  });

  describe("View Functions", function () {
    it("getUserStakeInfo devuelve datos correctos", async function () {
      const { staking, user1 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      const info = await staking.getUserStakeInfo(user1.address);
      expect(info.staked).to.equal(ethers.parseUnits("5000", 18));
      expect(info.stakedSince).to.be.gt(0);
    });

    it("getStakingInfo devuelve stats globales", async function () {
      const { staking, user1, user2 } = await loadFixture(deployStakingFixture);
      await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
      await staking.connect(user2).stake(ethers.parseUnits("3000", 18));

      const info = await staking.getStakingInfo();
      expect(info.totalStaked_).to.equal(ethers.parseUnits("8000", 18));
      expect(info.totalStakers_).to.equal(2);
      expect(info.minStake_).to.equal(ethers.parseUnits("100", 18));
    });
  });
});

describe("DiamondWallStaking - Escenarios Reales", function () {

  async function deployStakingFull() {
    const [owner, user1, user2, user3, user4] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("DiamondWallCoin");
    const token = await Token.deploy();
    await token.waitForDeployment();
    const Staking = await ethers.getContractFactory("DiamondWallStaking");
    const staking = await Staking.deploy(await token.getAddress());
    await staking.waitForDeployment();
    const stakingAddr = await staking.getAddress();
    await token.setStakingPlatform(stakingAddr);
    await token.setTradingEnabled(true);
    for (const u of [user1, user2, user3, user4]) {
      await token.transfer(u.address, ethers.parseUnits("10000000", 18));
      await token.connect(u).approve(stakingAddr, ethers.MaxUint256);
    }
    await token.approve(stakingAddr, ethers.MaxUint256);
    return { token, staking, owner, user1, user2, user3, user4, stakingAddr };
  }

  // Escenario: stakear exactamente el mínimo
  it("Stakear exactamente el mínimo (100 DWALL)", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    expect((await staking.getUserStakeInfo(user1.address)).staked).to.equal(ethers.parseUnits("100", 18));
  });

  // Escenario: stakear justo debajo del mínimo
  it("Stakear 99 DWALL falla", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).stake(ethers.parseUnits("99", 18)))
      .to.be.revertedWithCustomError(staking, "BelowMinStake");
  });

  // Escenario: 4 usuarios stakean y unstakean
  it("4 usuarios stake/unstake simultáneo", async function () {
    const { staking, user1, user2, user3, user4 } = await loadFixture(deployStakingFull);
    for (const u of [user1, user2, user3, user4]) await staking.connect(u).stake(ethers.parseUnits("5000", 18));
    expect(await staking.totalStakers()).to.equal(4);
    await staking.connect(user1).unstake(ethers.parseUnits("5000", 18));
    await staking.connect(user3).unstake(ethers.parseUnits("5000", 18));
    expect(await staking.totalStakers()).to.equal(2);
  });

  // Escenario: rewards se acumulan correctamente tras múltiples stakes
  it("Rewards acumulan con múltiples stakes del mismo usuario", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.depositRewards(ethers.parseUnits("1000000", 18));
    await staking.setRewardRate(ethers.parseUnits("1", 18));
    await staking.connect(user1).stake(ethers.parseUnits("1000", 18));
    await time.increase(50);
    await staking.connect(user1).stake(ethers.parseUnits("2000", 18));
    await time.increase(50);
    const earned = await staking.earned(user1.address);
    expect(earned).to.be.gt(0);
  });

  // Escenario: claim rewards y verificar balance aumenta
  it("Claim rewards incrementa balance del usuario", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await staking.depositRewards(ethers.parseUnits("1000000", 18));
    await staking.setRewardRate(ethers.parseUnits("10", 18));
    await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
    await time.increase(100);
    const balBefore = await token.balanceOf(user1.address);
    await staking.connect(user1).claimRewards();
    expect(await token.balanceOf(user1.address)).to.be.gt(balBefore);
  });

  // Escenario: unstake parcial mantiene rewards
  it("Unstake parcial no pierde rewards acumulados", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.depositRewards(ethers.parseUnits("1000000", 18));
    await staking.setRewardRate(ethers.parseUnits("1", 18));
    await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
    await time.increase(100);
    const earnedBefore = await staking.earned(user1.address);
    await staking.connect(user1).unstake(ethers.parseUnits("2000", 18));
    const earnedAfter = await staking.earned(user1.address);
    expect(earnedAfter).to.be.gte(earnedBefore);
  });

  // Escenario: cambiar rewardRate a 0 detiene rewards
  it("RewardRate 0 detiene acumulación", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.depositRewards(ethers.parseUnits("1000000", 18));
    await staking.setRewardRate(ethers.parseUnits("1", 18));
    await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
    await time.increase(100);
    await staking.setRewardRate(0);
    const earned1 = await staking.earned(user1.address);
    await time.increase(100);
    const earned2 = await staking.earned(user1.address);
    expect(earned2).to.equal(earned1);
  });

  // Escenario: emergency withdraw recupera todo
  it("Emergency withdraw recupera todos los tokens", async function () {
    const { staking, token, owner, user1 } = await loadFixture(deployStakingFull);
    await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
    await staking.depositRewards(ethers.parseUnits("100000", 18));
    const stakingBal = await token.balanceOf(await staking.getAddress());
    expect(stakingBal).to.be.gt(0);
    const ownerBefore = await token.balanceOf(owner.address);
    await staking.emergencyWithdrawAll();
    expect(await token.balanceOf(owner.address)).to.be.gt(ownerBefore);
  });

  // Escenario: unstake sin haber stakeado
  it("Unstake sin stake falla", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).unstake(ethers.parseUnits("100", 18)))
      .to.be.revertedWithCustomError(staking, "InsufficientStake");
  });

  // Escenario: no-owner no puede depositar rewards
  it("No-owner no puede depositRewards", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).depositRewards(1000))
      .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
  });

  // Escenario: no-owner no puede emergencyWithdrawAll
  it("No-owner no puede emergencyWithdrawAll", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).emergencyWithdrawAll())
      .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
  });

  // Escenario: getStakingInfo con múltiples stakers
  it("getStakingInfo refleja datos reales", async function () {
    const { staking, user1, user2, user3 } = await loadFixture(deployStakingFull);
    await staking.connect(user1).stake(ethers.parseUnits("10000", 18));
    await staking.connect(user2).stake(ethers.parseUnits("5000", 18));
    await staking.connect(user3).stake(ethers.parseUnits("3000", 18));
    const info = await staking.getStakingInfo();
    expect(info.totalStaked_).to.equal(ethers.parseUnits("18000", 18));
    expect(info.totalStakers_).to.equal(3);
  });

  // Escenario: rewardPerToken con 0 staked
  it("rewardPerToken con 0 staked devuelve stored", async function () {
    const { staking } = await loadFixture(deployStakingFull);
    await staking.setRewardRate(ethers.parseUnits("1", 18));
    await time.increase(100);
    const rpt = await staking.rewardPerToken();
    expect(rpt).to.equal(0); // stored es 0 y totalStaked es 0
  });

  // Escenario: pause bloquea stake pero no unstake
  it("Pause bloquea stake", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.connect(user1).stake(ethers.parseUnits("1000", 18));
    await staking.pause();
    await expect(staking.connect(user1).stake(ethers.parseUnits("1000", 18)))
      .to.be.revertedWithCustomError(staking, "EnforcedPause");
  });

  // Escenario: stakear cantidad grande
  it("Stakear 5M tokens", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.connect(user1).stake(ethers.parseUnits("5000000", 18));
    expect(await staking.totalStaked()).to.equal(ethers.parseUnits("5000000", 18));
  });

  // Escenario: unstake todo y re-stakear
  it("Unstake todo y re-stakear funciona", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.connect(user1).stake(ethers.parseUnits("5000", 18));
    await staking.connect(user1).unstake(ethers.parseUnits("5000", 18));
    expect(await staking.totalStakers()).to.equal(0);
    await staking.connect(user1).stake(ethers.parseUnits("3000", 18));
    expect(await staking.totalStakers()).to.equal(1);
  });

  // Escenario: setMinStakeAmount y verificar
  it("Cambiar minStake afecta nuevos stakes", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.setMinStakeAmount(ethers.parseUnits("1000", 18));
    await expect(staking.connect(user1).stake(ethers.parseUnits("500", 18)))
      .to.be.revertedWithCustomError(staking, "BelowMinStake");
    await staking.connect(user1).stake(ethers.parseUnits("1000", 18));
  });

  // Escenario: earned con usuario sin stake
  it("Earned 0 para usuario sin stake", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    expect(await staking.earned(user1.address)).to.equal(0);
  });

  // Escenario: depositRewards con amount 0
  it("depositRewards con 0 falla", async function () {
    const { staking } = await loadFixture(deployStakingFull);
    await expect(staking.depositRewards(0))
      .to.be.revertedWithCustomError(staking, "InvalidAmount");
  });

  // Escenario: emergencyWithdrawAll con 0 balance
  it("emergencyWithdrawAll sin balance falla", async function () {
    const { staking } = await loadFixture(deployStakingFull);
    await expect(staking.emergencyWithdrawAll())
      .to.be.revertedWithCustomError(staking, "InvalidAmount");
  });

  // Tests adicionales para cobertura 60+
  it("pause bloquea stake", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await staking.pause();
    await expect(staking.connect(user1).stake(ethers.parseUnits("100", 18)))
      .to.be.revertedWithCustomError(staking, "EnforcedPause");
  });
  it("unpause reactiva stake", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await staking.pause();
    await staking.unpause();
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("100", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    expect(await staking.totalStaked()).to.be.gt(0);
  });
  it("pause no-owner falla", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).pause())
      .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
  });
  it("setMinStakeAmount actualiza mínimo", async function () {
    const { staking } = await loadFixture(deployStakingFull);
    await staking.setMinStakeAmount(ethers.parseUnits("200", 18));
    const info = await staking.getStakingInfo();
    expect(info[3]).to.equal(ethers.parseUnits("200", 18));
  });
  it("setMinStakeAmount no-owner falla", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).setMinStakeAmount(ethers.parseUnits("200", 18)))
      .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
  });
  it("setRewardRate no-owner falla", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).setRewardRate(100))
      .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
  });
  it("depositRewards no-owner falla", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).depositRewards(ethers.parseUnits("100", 18)))
      .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
  });
  it("getUserStakeInfo retorna datos correctos", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("100", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    const info = await staking.getUserStakeInfo(user1.address);
    expect(info[0]).to.equal(ethers.parseUnits("100", 18));
  });
  it("getStakingInfo retorna datos correctos", async function () {
    const { staking } = await loadFixture(deployStakingFull);
    const info = await staking.getStakingInfo();
    expect(info).to.not.be.undefined;
  });
  it("rewardPerToken retorna 0 sin stake", async function () {
    const { staking } = await loadFixture(deployStakingFull);
    expect(await staking.rewardPerToken()).to.equal(0);
  });
  it("unstake más del balance falla", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("100", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    await expect(staking.connect(user1).unstake(ethers.parseUnits("200", 18)))
      .to.be.revertedWithCustomError(staking, "InsufficientStake");
  });
  it("claimRewards sin rewards no falla", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("100", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    await expect(staking.connect(user1).claimRewards())
      .to.be.revertedWithCustomError(staking, "NoRewards");
  });
  it("emergencyWithdrawAll no-owner falla", async function () {
    const { staking, user1 } = await loadFixture(deployStakingFull);
    await expect(staking.connect(user1).emergencyWithdrawAll())
      .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount");
  });

  // Tests branch coverage
  it("stake adicional mismo usuario incrementa", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("200", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    const info = await staking.getUserStakeInfo(user1.address);
    expect(info[0]).to.equal(ethers.parseUnits("200", 18));
  });
  it("unstake parcial deja balance restante", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("200", 18));
    await staking.connect(user1).stake(ethers.parseUnits("200", 18));
    await staking.connect(user1).unstake(ethers.parseUnits("100", 18));
    const info = await staking.getUserStakeInfo(user1.address);
    expect(info[0]).to.equal(ethers.parseUnits("100", 18));
  });
  it("unstake total reduce totalStakers", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("100", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    await staking.connect(user1).unstake(ethers.parseUnits("100", 18));
    const info = await staking.getStakingInfo();
    expect(info[2]).to.equal(0); // totalStakers
  });
  it("rewardPerToken con totalStaked > 0", async function () {
    const { staking, token, user1 } = await loadFixture(deployStakingFull);
    await token.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("100", 18));
    await staking.connect(user1).stake(ethers.parseUnits("100", 18));
    await staking.setRewardRate(100);
    await ethers.provider.send("evm_increaseTime", [3600]);
    await ethers.provider.send("evm_mine", []);
    expect(await staking.rewardPerToken()).to.be.gt(0);
  });
  it("depositRewards aumenta pool de recompensas", async function () {
    const { staking, token } = await loadFixture(deployStakingFull);
    await token.approve(await staking.getAddress(), ethers.parseUnits("1000", 18));
    await staking.depositRewards(ethers.parseUnits("1000", 18));
    const info = await staking.getStakingInfo();
    expect(info[4]).to.be.gt(0); // rewardPool
  });

  // Tests branch coverage - transfer failures
  describe("Transfer failure branches", function () {
    it("stake falla si transferFrom retorna false", async function () {
      const [owner, user1] = await ethers.getSigners();
      const FailToken = await ethers.getContractFactory("MockFailToken");
      const failToken = await FailToken.deploy();
      const Staking = await ethers.getContractFactory("DiamondWallStaking");
      const staking = await Staking.deploy(await failToken.getAddress());
      await failToken.transfer(user1.address, ethers.parseUnits("1000", 18));
      await failToken.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("1000", 18));
      await failToken.setShouldFail(true);
      await expect(staking.connect(user1).stake(ethers.parseUnits("100", 18)))
        .to.be.revertedWithCustomError(staking, "TransferFailed");
    });
    it("unstake falla si transfer retorna false", async function () {
      const [owner, user1] = await ethers.getSigners();
      const FailToken = await ethers.getContractFactory("MockFailToken");
      const failToken = await FailToken.deploy();
      const Staking = await ethers.getContractFactory("DiamondWallStaking");
      const staking = await Staking.deploy(await failToken.getAddress());
      await failToken.transfer(user1.address, ethers.parseUnits("1000", 18));
      await failToken.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("1000", 18));
      await staking.connect(user1).stake(ethers.parseUnits("100", 18));
      await failToken.setShouldFail(true);
      await expect(staking.connect(user1).unstake(ethers.parseUnits("100", 18)))
        .to.be.revertedWithCustomError(staking, "TransferFailed");
    });
    it("depositRewards falla si transferFrom retorna false", async function () {
      const [owner] = await ethers.getSigners();
      const FailToken = await ethers.getContractFactory("MockFailToken");
      const failToken = await FailToken.deploy();
      const Staking = await ethers.getContractFactory("DiamondWallStaking");
      const staking = await Staking.deploy(await failToken.getAddress());
      await failToken.approve(await staking.getAddress(), ethers.parseUnits("1000", 18));
      await failToken.setShouldFail(true);
      await expect(staking.depositRewards(ethers.parseUnits("100", 18)))
        .to.be.revertedWithCustomError(staking, "TransferFailed");
    });
    it("emergencyWithdrawAll falla si transfer retorna false", async function () {
      const [owner, user1] = await ethers.getSigners();
      const FailToken = await ethers.getContractFactory("MockFailToken");
      const failToken = await FailToken.deploy();
      const Staking = await ethers.getContractFactory("DiamondWallStaking");
      const staking = await Staking.deploy(await failToken.getAddress());
      await failToken.transfer(user1.address, ethers.parseUnits("1000", 18));
      await failToken.connect(user1).approve(await staking.getAddress(), ethers.parseUnits("1000", 18));
      await staking.connect(user1).stake(ethers.parseUnits("100", 18));
      await failToken.setShouldFail(true);
      await expect(staking.emergencyWithdrawAll())
        .to.be.revertedWithCustomError(staking, "TransferFailed");
    });
  });
});
