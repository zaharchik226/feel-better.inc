# Feel Better.inc

An anonymous help platform where people can ask questions and get support. Everything is encrypted, so your messages stay private.

## What It Does

People can post questions or problems (publicly or privately), and others can respond with helpful messages. All content is encrypted using Fully Homomorphic Encryption (FHE), so even the blockchain can't read what you're sharing.

## Features

- Post encrypted questions in different categories
- Respond to posts with encrypted messages
- Rate helpful responses (1-5 stars)
- Thank people for their help
- Save favorite posts
- Track your posts and responses
- Get notified about new responses
- See statistics about how many people you've helped

## How to Use

1. Connect your wallet
2. Choose a category and write your question
3. Choose public or private post
4. Content gets encrypted and goes on-chain
5. Others can decrypt and respond
6. You can decrypt responses when ready

## Setup

```bash
npm install
```

Create `.env.local`:

```env
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
NEXT_PUBLIC_HELPBOX_CONTRACT_ADDRESS=0x770BCe30d5B4c9CeedeE8BDF3606Ae3Bc3281552
NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=your_walletconnect_id
PRIVATE_KEY=your_private_key_for_deployment
```

Run locally:

```bash
npm run dev
```

## Deploy Contract

```bash
npm run deploy:helpbox
```

## Contract

**Address**: `0x770BCe30d5B4c9CeedeE8BDF3606Ae3Bc3281552`  
**Network**: Sepolia testnet

## Tech Stack

- Next.js 14, React, TypeScript
- Tailwind CSS
- Zama FHEVM Relayer SDK
- Wagmi, RainbowKit
- Solidity smart contract

## License

MIT
