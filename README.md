# DiamondWall ($DWALL) — Security Audit Repository

## 📋 Project Overview
DiamondWall is a DeFi platform on Binance Smart Chain (BSC) that generates real yield through Venus Protocol. BNB from token purchases is automatically split 50/45/5 (Venus/Liquidity/Admin), generating passive yields for holders.

## 🔗 Contracts
| Contract | Description |
|---|---|
| DiamondWallCoin | ERC20 token, anti-manipulation, fixed supply |
| DiamondWallTreasuryV4 | Venus Protocol integration, 50/45/5 split |
| DiamondWallPresale | Instant token delivery, 620K DWALL/BNB |
| DiamondWallStaking | Autonomous staking with rewards |
| DiamondWallAirdrop | Public claim + admin campaigns |
| LiquidityManager | Auto-distribution to 4 DEXs |

## 🛡️ Security Results
| Tool | Result |
|---|---|
| Slither (Trail of Bits) | 0 Critical / 0 High / 0 Medium |
| Solhint | 0 Errors |
| Surya | All admin functions protected |
| Solidity Metrics | 435 nSLOC, 0 dangerous patterns |
| Hardhat Coverage | 91.96% global, 82.41% branch |
| Hardhat Tests | 406 passing / 0 failing |

## 🔐 Security Guarantees
- ✅ Fixed supply — no mint function post-constructor
- ✅ No blacklist — no address freezing
- ✅ No freeze — admin cannot freeze wallets
- ✅ Irreversible trading lock (lockTrading())
- ✅ Anti-whale limits (min 1% of supply)
- ✅ Pool BNB non-withdrawable to personal wallets
- ✅ Renounceable ownership
- ✅ ReentrancyGuard on all fund transfers
- ✅ 0% transfer fee
- ✅ No assembly, no delegatecall, no selfdestruct
- ✅ OpenZeppelin v5 only dependencies

## 📁 Reports
All audit reports are in `/reports/` directory.

## 🧪 Running Tests
\`\`\`bash
npm install
npx hardhat test
npx hardhat coverage
\`\`\`

## 📅 Audit Date
June 2026 — Pre-mainnet audit
Network: BSC Testnet (Chain ID: 97)
Status: Ready for BSC Mainnet deployment

## ⚠️ Disclaimer
This is an automated security audit. A professional external audit (CertiK/Hacken) is planned after mainnet launch and TVL growth.
