# Part 8: CI/CD and Infrastructure as Code — Zero-Touch Deployments

> "The best deployment is one you don't have to think about."

## Quick Summary

- Three GitHub Actions workflows: CI, Deploy, and Terraform
- Terraform Cloud manages Cloudflare infrastructure
- Push to main triggers automatic deployment across all services
- The entire process takes under 5 minutes

---

## The Goal: Push and Forget

When I push to main, I want:
1. Tests to run
2. If tests pass, infrastructure to update
3. API to deploy to Workers
4. Frontend to build and deploy to Pages
5. Database migrations to run
6. Smoke tests to verify everything works

No manual steps. No clicking "approve" in dashboards. Zero-touch deployment.

```mermaid
flowchart LR
    subgraph "Developer"
        PUSH["git push"]
    end
    
    subgraph "GitHub Actions"
        CI["CI Workflow"]
        TF["Terraform Workflow"]
        DEPLOY["Deploy Workflow"]
    end
    
    subgraph "Cloudflare"
        D1["D1 Database"]
        R2["R2 Bucket"]
        KV["KV Store"]
        W["Workers"]
        P["Pages"]
    end
    
    PUSH --> CI
    PUSH --> TF
    CI --> DEPLOY
    TF --> D1 & R2 & KV
    DEPLOY --> W & P
    
    style PUSH fill:#e3f2fd,stroke:#1565c0,stroke-width:2px
    style DEPLOY fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
```

---

## The Three Workflows

### Workflow 1: CI (Continuous Integration)

Runs on every push and pull request. Gates the deploy workflow.

```yaml
# .github/workflows/ci.yml

name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

env:
  NODE_VERSION: '20'
  PNPM_VERSION: '9'

jobs:
  lint-and-typecheck:
    name: Lint & Type Check
    runs-on: ubuntu-latest
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup pnpm
        uses: pnpm/action-setup@v2
        with:
          version: ${{ env.PNPM_VERSION }}

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Build shared package
        run: pnpm --filter @auction/shared build

      - name: Type check
        run: pnpm run typecheck

      - name: Lint
        run: pnpm run lint

  test:
    name: Unit Tests
    runs-on: ubuntu-latest
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup pnpm
        uses: pnpm/action-setup@v2
        with:
          version: ${{ env.PNPM_VERSION }}

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Build shared package
        run: pnpm --filter @auction/shared build

      - name: Run unit tests
        run: pnpm run test

  build:
    name: Build All Packages
    runs-on: ubuntu-latest
    needs: [lint-and-typecheck, test]
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup pnpm
        uses: pnpm/action-setup@v2
        with:
          version: ${{ env.PNPM_VERSION }}

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Build all packages
        run: pnpm run build
```

**Job dependency graph:**

```mermaid
graph TB
    LINT["Lint & Type Check"]
    TEST["Unit Tests"]
    BUILD["Build All"]
    
    LINT --> BUILD
    TEST --> BUILD
    
    style BUILD fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
```

---

### Workflow 2: Deploy (Continuous Deployment)

Runs only on main after tests pass.

```yaml
# .github/workflows/deploy.yml

name: Deploy

on:
  push:
    branches: [main]
  workflow_dispatch:

jobs:
  test:
    name: Run Tests
    runs-on: ubuntu-latest
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4
      # ... setup steps ...
      - name: Run tests
        run: pnpm run test

  deploy-api:
    name: Deploy API to Cloudflare Workers
    runs-on: ubuntu-latest
    environment: production
    needs: test
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4
      # ... setup steps ...
      - name: Deploy to Cloudflare Workers
        working-directory: packages/api
        run: npx wrangler deploy
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}

  deploy-frontend:
    name: Deploy Frontend to Cloudflare Pages
    runs-on: ubuntu-latest
    environment: production
    needs: deploy-api
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4
      # ... setup steps ...
      - name: Build frontend
        run: pnpm --filter @auction/frontend build
        env:
          VITE_API_URL: ${{ secrets.API_URL }}

      - name: Deploy to Cloudflare Pages
        working-directory: packages/frontend
        run: npx wrangler pages deploy dist --project-name=auction-platform
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}

  run-migrations:
    name: Run D1 Migrations
    runs-on: ubuntu-latest
    environment: production
    needs: deploy-api
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4
      # ... setup steps ...
      - name: Run D1 migrations
        working-directory: packages/api
        run: npx wrangler d1 execute auction-actors-db --file=src/db/schema.sql --remote
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}

  smoke-tests:
    name: Smoke Tests
    runs-on: ubuntu-latest
    needs: [deploy-api, deploy-frontend, run-migrations]
    
    steps:
      - name: Wait for deployments to propagate
        run: sleep 10

      - name: Health check API
        run: |
          response=$(curl -s -o /dev/null -w "%{http_code}" https://api.auction.example.com/health)
          if [ "$response" != "200" ]; then
            echo "API health check failed with status $response"
            exit 1
          fi
          echo "API health check passed"

      - name: Health check Frontend
        run: |
          response=$(curl -s -o /dev/null -w "%{http_code}" https://auction.example.com)
          if [ "$response" != "200" ]; then
            echo "Frontend health check failed with status $response"
            exit 1
          fi
          echo "Frontend health check passed"
```

**Deploy job dependency graph:**

```mermaid
graph TB
    TEST["Run Tests"]
    API["Deploy API"]
    FE["Deploy Frontend"]
    MIG["Run Migrations"]
    SMOKE["Smoke Tests"]
    
    TEST --> API
    API --> FE
    API --> MIG
    FE --> SMOKE
    MIG --> SMOKE
    
    style SMOKE fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
```

---

### Workflow 3: Terraform (Infrastructure)

Runs when files in `infra/` change.

```yaml
# .github/workflows/terraform.yml

name: Terraform

on:
  push:
    branches: [main]
    paths: ['infra/**']
  pull_request:
    paths: ['infra/**']
  workflow_dispatch:

env:
  TF_VERSION: '1.6'
  TF_CLOUD_ORGANIZATION: 'josejalvarezmterraform'
  TF_WORKSPACE: 'auction-actors-platform'

jobs:
  terraform:
    name: Terraform
    runs-on: ubuntu-latest
    
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup Terraform
        uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: ${{ env.TF_VERSION }}
          cli_config_credentials_token: ${{ secrets.TF_API_TOKEN }}

      - name: Terraform Format Check
        working-directory: infra
        run: terraform fmt -check -recursive
        continue-on-error: true

      - name: Terraform Init
        working-directory: infra
        run: terraform init

      - name: Terraform Validate
        working-directory: infra
        run: terraform validate

      - name: Terraform Plan
        id: plan
        working-directory: infra
        run: terraform plan -no-color -out=tfplan
        continue-on-error: true

      - name: Comment Plan on PR
        if: github.event_name == 'pull_request'
        uses: actions/github-script@v7
        with:
          script: |
            const output = `#### Terraform Plan 📖
            \`\`\`
            ${{ steps.plan.outputs.stdout }}
            \`\`\``;
            
            github.rest.issues.createComment({
              issue_number: context.issue.number,
              owner: context.repo.owner,
              repo: context.repo.repo,
              body: output
            })

      - name: Terraform Apply
        if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
        working-directory: infra
        run: terraform apply -auto-approve tfplan
```

**Key features:**
- **Path filter**: Only runs when `infra/` files change
- **PR comments**: Shows plan output on pull requests
- **Auto-apply**: Applies changes automatically on main

---

## Terraform: Infrastructure as Code

### Why Terraform

I could create Cloudflare resources through the dashboard or CLI. But:
- Dashboard changes aren't tracked
- CLI commands are imperative (run them again, get errors)
- Team members don't know what exists

Terraform is declarative: "This is what I want to exist." It figures out how to get there.

### The Infrastructure

```hcl
# infra/cloudflare.tf

# D1 Database
resource "cloudflare_d1_database" "auction_db" {
  account_id = var.cloudflare_account_id
  name       = "auction-actors-db"
}

# KV Namespace for sessions
resource "cloudflare_workers_kv_namespace" "sessions" {
  account_id = var.cloudflare_account_id
  title      = "${var.project_name}-sessions"
}

# R2 Bucket for images
resource "cloudflare_r2_bucket" "images" {
  account_id = var.cloudflare_account_id
  name       = "${var.project_name}-images"
  location   = "WNAM"
}

# Pages project
resource "cloudflare_pages_project" "frontend" {
  account_id        = var.cloudflare_account_id
  name              = "${var.project_name}-frontend"
  production_branch = "main"

  build_config {
    build_command   = "pnpm --filter @auction/shared build && pnpm --filter @auction/frontend build"
    destination_dir = "packages/frontend/dist"
  }

  source {
    type = "github"
    config {
      owner             = "josejalvarezm"
      repo_name         = "auction-platform"
      production_branch = "main"
    }
  }
}
```

### Terraform Cloud

Terraform state (what resources exist) needs to be stored somewhere:
- **Local**: Only works for one person
- **S3/GCS**: Need to set up bucket, locking
- **Terraform Cloud**: Free tier, built-in locking, run history

Configuration:

```hcl
# infra/main.tf

terraform {
  required_version = ">= 1.5"

  cloud {
    organization = "josejalvarezmterraform"

    workspaces {
      name = "auction-actors-platform"
    }
  }

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.0"
    }
  }
}
```

### Importing Existing Resources

The D1 database existed before Terraform. Instead of deleting and recreating:

```hcl
# Import existing resource
import {
  to = cloudflare_d1_database.auction_db
  id = "YOUR_ACCOUNT_ID/YOUR_DATABASE_ID"
}

resource "cloudflare_d1_database" "auction_db" {
  account_id = var.cloudflare_account_id
  name       = "auction-actors-db"
}
```

Terraform now manages the existing database without disruption.

---

## Secrets Management

Secrets live in three places:

```mermaid
graph TB
    subgraph "GitHub Secrets"
        GH1["CLOUDFLARE_API_TOKEN"]
        GH2["CLOUDFLARE_ACCOUNT_ID"]
        GH3["API_URL"]
        GH4["TF_API_TOKEN"]
    end
    
    subgraph "Terraform Cloud Variables"
        TF1["cloudflare_api_token<br/>(sensitive)"]
        TF2["cloudflare_account_id"]
    end
    
    subgraph "Wrangler.toml"
        W1["Bindings (D1, KV, R2)"]
        W2["Non-secret config"]
    end
    
    style GH1 fill:#ffcdd2,stroke:#c62828
    style GH4 fill:#ffcdd2,stroke:#c62828
    style TF1 fill:#ffcdd2,stroke:#c62828
```

**Rule**: Secrets never appear in code. They're injected at runtime.

---

## The Deployment Timeline

What happens when I push:

```mermaid
sequenceDiagram
    participant D as Developer
    participant GH as GitHub
    participant CI as CI Workflow
    participant TF as Terraform Workflow
    participant DEP as Deploy Workflow
    participant CF as Cloudflare
    
    D->>GH: git push main
    
    par Parallel workflows
        GH->>CI: Trigger CI
        GH->>TF: Trigger Terraform
        GH->>DEP: Trigger Deploy
    end
    
    CI->>CI: Lint, Type Check
    CI->>CI: Run Tests
    CI->>CI: Build All
    
    TF->>TF: terraform plan
    TF->>CF: terraform apply
    
    DEP->>DEP: Wait for tests
    DEP->>CF: Deploy Workers
    
    par Parallel deploys
        DEP->>CF: Deploy Pages
        DEP->>CF: Run Migrations
    end
    
    DEP->>CF: Smoke Tests
    DEP->>D: ✅ Complete (4m 32s)
```

Total time: **4 minutes 32 seconds** from push to production.

---

## Handling Failures

### Test Failures

If tests fail, deploy doesn't run. Simple.

```yaml
deploy-api:
  needs: test  # Won't run if test fails
```

### Terraform Failures

Terraform Cloud keeps state locked during applies. If an apply fails:
1. State is left in a known state
2. Next run will retry

### Deploy Failures

Workers and Pages deploys are atomic. Either the new version is live, or the old version stays.

**Rollback strategy:**

```bash
# Revert to previous commit
git revert HEAD
git push

# Or manually via Wrangler
wrangler rollback
```

---

## Debugging Deployments

### Viewing Workflow Logs

GitHub Actions → Repository → Actions tab → Click workflow run.

### Common Issues

**"Resource already exists"** in Terraform:

```bash
# Import the existing resource
terraform import cloudflare_d1_database.auction_db "account_id/db_id"
```

**"wrangler pages deploy" fails with pnpm:**

```bash
# Use npx instead of wrangler-action
run: npx wrangler pages deploy dist --project-name=auction-platform
```

**Migrations fail:**

```bash
# Check the SQL syntax locally first
npx wrangler d1 execute auction-actors-db --file=src/db/schema.sql --local
```

---

## The Measured Outcome

After setting up CI/CD:

**Expected results:**
- Faster deployments
- Fewer manual errors
- Confidence to deploy frequently

**Actual results:**
- **Deployment time**: 4m 32s (was 15+ minutes manually)
- **Deployment frequency**: 3-5 times per day (was once per day)
- **Failed deployments**: 2 (both caught by tests before reaching production)
- **Rollbacks needed**: 0
- **Time saved**: ~2 hours per week

**Surprising discoveries:**
- The smoke tests caught a production issue tests missed (wrong env variable)
- Terraform Cloud's run history is invaluable for debugging
- Parallel workflow runs occasionally cause race conditions (solved with `needs:`)

---

## Complete Architecture

```mermaid
graph TB
    subgraph "Source"
        GIT["GitHub Repository"]
    end
    
    subgraph "CI/CD"
        CI["CI Workflow<br/>(lint, test, build)"]
        TF["Terraform Workflow<br/>(infrastructure)"]
        DEP["Deploy Workflow<br/>(application)"]
    end
    
    subgraph "State"
        TFC["Terraform Cloud<br/>(infrastructure state)"]
    end
    
    subgraph "Cloudflare Edge"
        D1["D1 Database"]
        R2["R2 Storage"]
        KV["KV Sessions"]
        W["Workers API"]
        P["Pages Frontend"]
        DO["Durable Objects"]
    end
    
    subgraph "External"
        BT["Braintree"]
        RS["Resend Email"]
    end
    
    GIT --> CI
    GIT --> TF
    GIT --> DEP
    
    TF <--> TFC
    TF --> D1 & R2 & KV
    
    DEP --> W
    DEP --> P
    
    W --> DO
    DO --> D1
    W --> BT
    W --> RS
    
    style GIT fill:#e3f2fd,stroke:#1565c0,stroke-width:2px
    style W fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
    style DO fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
```

---

## The Core Principle

Deployments should be boring. The less you think about them, the better they're working.

Invest time upfront in CI/CD. It pays dividends every single day.

---

## Series Conclusion

Over eight posts, we've built a real-time auction platform:

1. **Actor Model**: Why actors solve race conditions
2. **Durable Objects**: How Cloudflare implements actors
3. **Event Sourcing**: Append-only logs for state
4. **Saga Pattern**: Distributed transactions that compensate
5. **State Machines**: Predictable state transitions
6. **WebSockets**: Real-time at the edge
7. **Testing**: Unit and integration testing for actors
8. **CI/CD**: Zero-touch deployments

The system handles:
- Real-time bidding with sub-100ms latency
- Payment holds and captures
- Automatic outbid notifications
- Full audit trails
- Zero-downtime deployments

All running on Cloudflare's edge, scaling automatically.

---

## What's Next for the Platform

Features I'm considering:
- **Watch lists**: Get notified when auctions you're watching get bids
- **Reserve prices**: Minimum price the seller will accept
- **Buy it now**: Skip the auction, pay a fixed price
- **Multi-item auctions**: Bid on lots, not just single items

If there's interest, I'll write follow-up posts on implementing these.

---

**Thank you for reading the series.** If you've built something similar, or have questions about the implementation, I'd love to hear from you.


