# Auction Actors Platform

An **actor-based real-time auction platform** demonstrating production-grade patterns: Actor Model, Event Sourcing, Saga Pattern, and Payment State Machines.

> **Philosophy:** "Can you walk to buy bread? Yes. But building a car lets you travel anywhere, explore, and teach others to drive."

## 🎯 What This Project Demonstrates

- **Actor Model** with Cloudflare Durable Objects
- **Event Sourcing** for auction history
- **Saga Pattern** for distributed transactions
- **Payment State Machines** with Braintree
- **Real-time WebSockets** for live bid updates
- **100% Free Tier** deployment on Cloudflare

## 🏗️ Architecture

```
Frontend (Cloudflare Pages)
    ↓
API Gateway (Cloudflare Workers + Hono)
    ↓
Actors (Durable Objects)
├── AuctionActor (per auction)
├── WalletActor (per user)
├── PaymentSagaActor (per settlement)
└── SessionActor (per WebSocket)
    ↓
Persistence (Cloudflare D1)
    ↓
Payments (Braintree Sandbox)
```

## 🚀 Quick Start

```bash
# Install dependencies
pnpm install

# Login to Cloudflare
npx wrangler login

# Create D1 database
npx wrangler d1 create auction-actors-db

# Run locally
pnpm dev

# Deploy
pnpm build
pnpm deploy:api
pnpm deploy:frontend
```

## 📁 Project Structure

```
├── packages/
│   ├── shared/          # Shared types and utilities
│   ├── api/             # Cloudflare Workers + Durable Objects
│   └── frontend/        # React + Vite + TailwindCSS
├── infra/               # Terraform infrastructure
├── scripts/             # Demo and utility scripts
└── docs/                # Blog series and documentation
```

## 💰 Cost

**£0/month** using Cloudflare free tier:
- Workers: 100K requests/day
- Durable Objects: Included
- D1: 5GB + 5M reads/day
- Pages: Unlimited
- Braintree Sandbox: Unlimited test transactions

## 📖 Blog Series

This project accompanies a 10-part blog series:

1. Actor Model Fundamentals
2. Durable Objects Implementation
3. Event Sourcing Patterns
4. Saga Pattern for Distributed Transactions
5. Payment State Machines
6. CQRS: Separating Commands from Queries
7. Real-Time WebSockets
8. Testing Actors
9. Cost Analysis

## 📄 License

MIT
