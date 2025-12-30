# Auction Actors Platform: Blog Series

> **Building a Production-Grade Auction Platform with Actor Model, Event Sourcing, and Saga Pattern on Cloudflare's Edge**

This 9-part blog series documents the architectural decisions, trade-offs, and measured outcomes from building a real-time auction platform using Cloudflare Durable Objects.

## Why This Project Exists

A friend introduced me to [Akka.NET](https://getakka.net/) and the actor model. The pattern was elegant: instead of shared state with locks, each actor owns its state and processes messages sequentially. No race conditions by design.

But I wanted to explore this pattern without running my own infrastructure. Could I implement actor model principles on a cloud free tier?

Cloudflare's Durable Objects turned out to be the answer: actors at the edge, with built-in persistence, running on a generous free tier. The auction platform became the vehicle to validate whether these patterns work in practice—not just in theory.

## Series Philosophy

This isn't a tutorial. It's a **validation case study** demonstrating how distributed systems patterns perform in production, with real trade-off analysis and measured outcomes.

**Target Audience:** Working engineers who want to understand practical implementation of patterns they may not use daily.

---

## The Posts

| # | Title | Focus |
|---|-------|-------|
| 1 | [Actor Model: Why I Chose It](01-actor-model-why.md) | The problem that led to actors, not traditional services |
| 2 | [Durable Objects Deep Dive](02-durable-objects-deep-dive.md) | Cloudflare's implementation of the actor model |
| 3 | [Event Sourcing: The Audit Trail That Saved Me](03-event-sourcing.md) | Append-only logs and state reconstruction |
| 4 | [Saga Pattern: When Transactions Span Actors](04-saga-pattern.md) | Distributed transactions with compensation |
| 5 | [Payment State Machines](05-payment-state-machines.md) | Modelling payment flows that never get stuck |
| 6 | [Real-time WebSockets at the Edge](06-websockets-edge.md) | Hibernatable WebSockets and live bid updates |
| 7 | [Testing Actors: Unit, Integration, and Chaos](07-testing-actors.md) | Testing patterns for stateful distributed systems |
| 8 | [CI/CD and Infrastructure as Code](08-cicd-terraform.md) | GitHub Actions, Terraform Cloud, and zero-touch deploys |
| 9 | [Pub/Sub Lite: Eliminating Polling](09-pubsub-lite.md) | Event-driven architecture with push notifications |

---

## Architecture Overview

```mermaid
graph TB
    subgraph "Client Layer"
        FE["Frontend<br/>React + Vite"]
    end
    
    subgraph "Edge Layer (Cloudflare)"
        API["API Gateway<br/>Workers + Hono"]
        
        subgraph "Actor Layer (Durable Objects)"
            AA["AuctionActor<br/>Per Auction"]
            WA["WalletActor<br/>Per User"]
            SA["SessionActor<br/>Per WebSocket"]
            PA["PaymentSagaActor<br/>Per Settlement"]
        end
    end
    
    subgraph "Persistence"
        D1["D1 Database<br/>SQLite at Edge"]
        R2["R2 Storage<br/>Images"]
    end
    
    subgraph "External"
        BT["Braintree<br/>Payments"]
        RS["Resend<br/>Email"]
    end
    
    FE -->|HTTP/WS| API
    API --> AA
    API --> WA
    API --> SA
    AA --> PA
    AA --> D1
    WA --> D1
    PA --> WA
    PA --> BT
    PA --> RS
    API --> R2
    
    style AA fill:#e3f2fd,stroke:#1976d2,stroke-width:3px
    style WA fill:#e8f5e9,stroke:#4caf50,stroke-width:2px
    style PA fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style SA fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
```

---

## Key Metrics (Production)

| Metric | Value |
|--------|-------|
| **Bid Latency (p50)** | 11ms |
| **Bid Latency (p95)** | 18ms |
| **WebSocket Connect** | 23ms |
| **Monthly Cost** | £0 (free tier) |
| **Deployment Time** | 47s (full pipeline) |
| **Test Coverage** | 69 tests (64 unit + 5 integration) |

---

## Repository

**GitHub:** [auction-actors-platform](https://github.com/josejalvarezm/auction-platform)

**Live Demo:**
- Frontend: https://auction.example.com
- API: https://api.auction.example.com

---

## Reading Order

Start with **Part 1** if you want the full journey. Jump to specific parts if you're interested in particular patterns:

- **Actor Model newcomer?** → Start at Part 1
- **Already know actors, curious about Cloudflare?** → Start at Part 2
- **Just here for Saga Pattern?** → Jump to Part 4
- **Payment system design?** → Part 5
- **Testing distributed systems?** → Part 7

---

*Last updated: December 2025*

