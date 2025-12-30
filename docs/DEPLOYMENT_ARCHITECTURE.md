# Deployment Architecture Guide

> Best practices for Infrastructure as Code, CI/CD, and Testing in an open source engineering project.

---

## Architecture Overview

This project demonstrates **production-grade deployment practices**:

| Layer | Tool | Purpose |
|-------|------|---------|
| **Infrastructure** | Terraform + Terraform Cloud | Create & manage cloud resources |
| **Application** | Wrangler | Deploy code to Cloudflare |
| **Automation** | GitHub Actions | Orchestrate everything |
| **Quality** | Vitest + Playwright | Ensure code works |

```mermaid
flowchart TB
    subgraph "Developer Workflow"
        DEV[Developer] -->|"git push"| GH[GitHub]
    end
    
    subgraph "GitHub Actions - CI/CD Pipeline"
        GH --> CI[CI: Lint + Type Check + Test]
        CI -->|"on PR"| TFPLAN[Terraform Plan]
        CI -->|"on merge"| TFAPPLY[Terraform Apply]
        TFAPPLY --> DEPLOY[Wrangler Deploy]
        DEPLOY --> SMOKE[Smoke Tests]
    end
    
    subgraph "Terraform Cloud"
        TFPLAN -->|"stores plan"| TFC[(State Management)]
        TFAPPLY -->|"updates state"| TFC
    end
    
    subgraph "Cloudflare"
        TFAPPLY -->|"creates"| INFRA[D1, KV, Pages Project]
        DEPLOY -->|"deploys"| APP[Worker + Frontend]
    end
    
    style CI fill:#2563eb,color:#fff
    style TFPLAN fill:#7c3aed,color:#fff
    style TFAPPLY fill:#7c3aed,color:#fff
    style DEPLOY fill:#f97316,color:#fff
    style SMOKE fill:#22c55e,color:#000
```

---

## The Two-Layer Model

### Why Two Layers?

```mermaid
flowchart LR
    subgraph "Layer 1: Infrastructure (Terraform)"
        direction TB
        TF[infra/*.tf]
        TF --> D1[(D1 Database)]
        TF --> KV[(KV Namespace)]
        TF --> PP[Pages Project]
        TF --> DNS[DNS Records]
    end
    
    subgraph "Layer 2: Application (Wrangler)"
        direction TB
        CODE[packages/*]
        CODE --> API[Worker Code]
        CODE --> FE[Frontend Code]
        CODE --> MIG[DB Migrations]
    end
    
    D1 -.->|"app uses"| API
    PP -.->|"app uses"| FE
    
    style TF fill:#7c3aed,color:#fff
    style CODE fill:#f97316,color:#fff
```

| Layer | Changes | Frequency | Risk |
|-------|---------|-----------|------|
| **Infrastructure** | Database, DNS, Projects | Rarely | High (destructive) |
| **Application** | Code, Features, Fixes | Often | Low (rollback easy) |

---

## Complete CI/CD Pipeline

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant GH as GitHub
    participant CI as GitHub Actions
    participant TFC as Terraform Cloud
    participant CF as Cloudflare
    
    Note over Dev,CF: Pull Request Flow
    Dev->>GH: Create PR
    GH->>CI: Trigger CI
    CI->>CI: pnpm install
    CI->>CI: Type Check (tsc)
    CI->>CI: Lint (eslint)
    CI->>CI: Unit Tests (vitest)
    CI->>TFC: terraform plan
    TFC-->>GH: Post plan as PR comment
    
    Note over Dev,CF: Merge to Main
    Dev->>GH: Merge PR
    GH->>CI: Trigger Deploy
    CI->>TFC: terraform apply
    TFC->>CF: Create/update infrastructure
    CI->>CF: wrangler deploy (API)
    CI->>CF: wrangler pages deploy (Frontend)
    CI->>CF: wrangler d1 execute (Migrations)
    CI->>CI: Smoke tests
    CI-->>Dev: Slack/Email notification
```

---

## Testing Strategy

```mermaid
flowchart TB
    subgraph "Test Pyramid"
        direction TB
        E2E[E2E Tests - Playwright]
        INT[Integration Tests - Miniflare]
        UNIT[Unit Tests - Vitest]
    end
    
    subgraph "Coverage"
        E2E --> E2E_COV[Full user flows<br/>Login → Bid → Win]
        INT --> INT_COV[API endpoints<br/>Durable Objects]
        UNIT --> UNIT_COV[Utils, Validators<br/>Pure functions]
    end
    
    style UNIT fill:#22c55e,color:#000
    style INT fill:#3b82f6,color:#fff
    style E2E fill:#8b5cf6,color:#fff
```

### Test Types

| Type | Tool | What It Tests | Speed |
|------|------|---------------|-------|
| **Unit** | Vitest | Pure functions, utilities | Fast (ms) |
| **Integration** | Vitest + Miniflare | API routes, Durable Objects | Medium (s) |
| **E2E** | Playwright | Full browser flows | Slow (min) |
| **Smoke** | curl/fetch | Post-deploy health | Fast (ms) |

---

## GitHub Actions Workflows

### 1. CI Pipeline (`ci.yml`)

Runs on every PR and push:

```mermaid
flowchart LR
    TRIGGER[Push/PR] --> INSTALL[Install deps]
    INSTALL --> BUILD[Build shared]
    BUILD --> PARALLEL
    
    subgraph PARALLEL[Parallel Jobs]
        TYPE[Type Check]
        LINT[Lint]
        UNIT[Unit Tests]
        INT[Integration Tests]
    end
    
    PARALLEL --> PASS{All Pass?}
    PASS -->|Yes| GREEN[✅ Ready to merge]
    PASS -->|No| RED[❌ Fix issues]
```

### 2. Deploy Pipeline (`deploy.yml`)

Runs on merge to main:

```mermaid
flowchart TB
    MERGE[Merge to main] --> TF[Terraform Apply]
    TF --> API[Deploy API]
    API --> FE[Deploy Frontend]
    FE --> MIG[Run Migrations]
    MIG --> SMOKE[Smoke Tests]
    SMOKE --> NOTIFY[Notify Team]
```

### 3. Terraform Pipeline (`terraform.yml`)

Infrastructure changes:

```mermaid
flowchart LR
    subgraph "On PR"
        PR[PR with infra changes] --> PLAN[terraform plan]
        PLAN --> COMMENT[Post plan to PR]
    end
    
    subgraph "On Merge"
        MERGE[Merge] --> APPLY[terraform apply]
        APPLY --> STATE[Update TF Cloud state]
    end
```

---

## Local Development vs CI/CD

```mermaid
flowchart TB
    subgraph "Local Development"
        DEV[Developer]
        DEV -->|"pnpm dev"| LOCAL[Local Vite server]
        DEV -->|"wrangler dev"| WDEV[Local Worker]
        DEV -->|"pnpm test"| TEST[Run tests]
    end
    
    subgraph "CI/CD (GitHub Actions)"
        GH[GitHub] -->|"automated"| CICD[Full pipeline]
        CICD --> PROD[Production deploy]
    end
    
    DEV -->|"git push"| GH
    
    style LOCAL fill:#22c55e,color:#000
    style WDEV fill:#22c55e,color:#000
    style PROD fill:#3b82f6,color:#fff
```

| Task | Local | CI/CD |
|------|-------|-------|
| **Run tests** | `pnpm test` | Automatic on PR |
| **Deploy API** | `wrangler deploy` (for testing) | Automatic on merge |
| **Deploy Frontend** | `wrangler pages deploy` (for testing) | Automatic on merge |
| **Infrastructure** | Never locally | Terraform Cloud |

---

## Terraform Cloud Integration

Your project uses Terraform Cloud for:

1. **State Management** - Shared state, no local `.tfstate` files
2. **Plan on PR** - See infrastructure changes before merge
3. **Apply on Merge** - Automatic infrastructure updates
4. **Audit Trail** - History of all changes

```hcl
# Already configured in main.tf
cloud {
  organization = "josejalvarezmterraform"
  workspaces {
    name = "auction-actors-platform"
  }
}
```

---

## Environment Strategy

```mermaid
flowchart LR
    subgraph "Branches"
        FEAT[feature/*] -->|PR| MAIN[main]
    end
    
    subgraph "Environments"
        MAIN -->|auto deploy| PROD[Production]
    end
    
    subgraph "Future: Multi-env"
        DEV_BR[dev branch] -.->|"optional"| STAGING[Staging]
        STAGING -.->|"promote"| PROD
    end
    
    style PROD fill:#22c55e,color:#000
    style STAGING fill:#f59e0b,color:#000
```

---

## Quick Reference

### Developer Commands

```bash
# Local development
pnpm dev                  # Start frontend dev server
pnpm --filter api dev     # Start API with wrangler dev
pnpm test                 # Run all tests
pnpm test:unit            # Run unit tests only
pnpm test:int             # Run integration tests

# Never run in production (CI/CD handles it)
# wrangler deploy         # Use CI/CD instead
# terraform apply         # Use CI/CD instead
```

### CI/CD Triggers

| Event | What Runs |
|-------|-----------|
| PR opened/updated | CI (lint, test, terraform plan) |
| PR merged to main | Deploy (terraform apply, wrangler deploy, smoke tests) |
| Manual trigger | Full pipeline via `workflow_dispatch` |

---

## Summary

This architecture demonstrates:

1. **Infrastructure as Code** - All resources defined in Terraform
2. **GitOps** - Git is the source of truth, CI/CD applies changes
3. **Test-Driven Quality** - Tests run before any deployment
4. **Separation of Concerns** - Infrastructure vs Application layers
5. **Automated Everything** - No manual deployments to production
