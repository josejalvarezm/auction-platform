# Complete Setup Guide

This guide covers all the setup steps needed to fully deploy and configure the Auction Actors Platform.

---

## Table of Contents

1. [Terraform Cloud Configuration](#1-terraform-cloud-configuration)
2. [PayPal Sandbox Linking](#2-paypal-sandbox-linking)
3. [GitHub Secrets Verification](#3-github-secrets-verification)
4. [Cloudflare Configuration](#4-cloudflare-configuration)

---

## 1. Terraform Cloud Configuration

The GitHub Actions Terraform workflow needs a variable set in Terraform Cloud to work properly.

### Why This Is Needed

The Terraform configuration uses `cloudflare_api_token` to manage your Cloudflare resources. While GitHub has the secret, Terraform Cloud also needs it because the actual `terraform apply` runs in Terraform Cloud's infrastructure.

### Step-by-Step Setup

**Option A: Using the Web UI (Recommended for Beginners)**

1. **Go to Terraform Cloud**
   - Open: https://app.terraform.io
   - Log in with your account

2. **Navigate to Your Workspace**
   - Click **Organizations** → **josejalvarezmterraform**
   - Click **Workspaces** → **auction-actors-platform**

3. **Add the Variable**
   - Click **Variables** tab (left sidebar)
   - Click **+ Add variable**
   - Fill in:
     - **Key**: `cloudflare_api_token`
     - **Value**: Your Cloudflare API token (same one in GitHub secrets)
     - **Category**: Select **Terraform variable**
     - **Sensitive**: ✅ Check this box (IMPORTANT!)
   - Click **Save variable**

4. **Verify**
   - You should see `cloudflare_api_token` listed with a 🔒 lock icon (indicating it's sensitive)

**Option B: Using the Script (Automated)**

If you have your tokens ready, run:

```powershell
# Set the environment variables temporarily
$env:TF_API_TOKEN = "YOUR_TERRAFORM_CLOUD_TOKEN"
$env:CLOUDFLARE_API_TOKEN = "YOUR_CLOUDFLARE_API_TOKEN"

# Run the setup script
node scripts/setup-terraform-cloud.js
```

### Finding Your Cloudflare API Token

If you don't have your token handy:

1. Go to https://dash.cloudflare.com/profile/api-tokens
2. Click **Create Token**
3. Use the **Edit Cloudflare Workers** template
4. Customize permissions:
   - **Account**: Cloudflare Pages (Edit), Workers Scripts (Edit)
   - **Zone**: All zones (or specific zone)
5. Click **Continue to summary** → **Create Token**
6. Copy the token (you can only see it once!)

---

## 2. PayPal Sandbox Linking

This section explains how to link PayPal sandbox to Braintree for testing payments.

### What This Does

Linking PayPal sandbox allows you to test the full payment flow:
- Users can "pay" with fake PayPal accounts
- No real money is involved
- Tests the complete bid-to-payment journey

### Prerequisites

- A Braintree Sandbox account (you have this: sandbox.braintreegateway.com)
- A PayPal Developer account (developer.paypal.com)

### Step 1: Create PayPal Sandbox Account

1. **Go to PayPal Developer**
   - Open: https://developer.paypal.com
   - Log in (or create an account)

2. **Access Sandbox Accounts**
   - Click **Dashboard** (top left)
   - Under **Testing Tools**, click **Sandbox accounts**
   
3. **Create Test Accounts** (if you don't have them)
   - You'll see existing sandbox accounts, or create new ones:
   - Click **Create account**
   - **Account Type**: Personal (buyer) or Business (merchant)
   - **Country**: Select your country
   - Click **Create**

4. **Note Your Sandbox Email**
   - You'll see an email like: `sb-xxxxx@personal.example.com`
   - This is your test buyer email

### Step 2: Create PayPal REST API App

1. **Go to Apps & Credentials**
   - Still in PayPal Developer
   - Click **Apps & Credentials** in the left menu
   - Make sure **Sandbox** toggle is ON (top right)

2. **Create an App**
   - Click **Create App**
   - **App Name**: `Auction Platform Sandbox`
   - **Sandbox Business Account**: Select your sandbox business account
   - Click **Create App**

3. **Get Your Credentials**
   - You'll see:
     - **Client ID**: `AbCdEf123...` (long string)
     - **Secret**: Click **Show** to reveal it
   - **Save these credentials!** You'll need them for Braintree.

### Step 3: Link PayPal in Braintree

1. **Go to Braintree Sandbox**
   - Open: https://sandbox.braintreegateway.com
   - Log in with your Braintree sandbox credentials

2. **Navigate to Processing Options**
   - Click the ⚙️ **Settings** gear icon (top right)
   - Click **Processing** in the left sidebar
   - Scroll down to **PayPal**

3. **Click "Link Sandbox" Button**
   - You should see a **Link Sandbox** or **Link PayPal Sandbox** button
   - Click it

4. **Enter PayPal App Credentials**
   - **Client ID**: Paste from Step 2
   - **Client Secret**: Paste from Step 2
   - Click **Link** or **Submit**

5. **Verify the Link**
   - After linking, you should see:
     - ✅ Status: **Linked** or **Active**
     - PayPal email shown
   - The "Link Sandbox" button changes to "Unlink"

### Step 4: Test the Integration

1. **Start Your App Locally**
   ```powershell
   pnpm dev
   ```

2. **Navigate to Wallet Page**
   - Open: http://localhost:5173/wallet (or your local URL)
   - Click **Add Funds**

3. **Choose PayPal**
   - In the Braintree Drop-in UI, select **PayPal**
   - A PayPal popup window opens

4. **Log in with Sandbox Account**
   - Use the sandbox personal email from Step 1
   - Password: Usually `12345678` for sandbox accounts
   - Complete the "payment"

5. **Success!**
   - The popup closes
   - Your wallet balance increases (sandbox funds)

### Troubleshooting

**"PayPal option not showing"**
- Make sure PayPal is enabled in Braintree Settings → Payment Methods
- Check that the link is active (not expired)

**"Popup blocked"**
- Allow popups for localhost in your browser
- Try a different browser

**"Invalid credentials"**
- Double-check Client ID and Secret
- Make sure you copied them from the Sandbox environment (not Live)

**"Login failed"**
- Use the sandbox email (ends in @personal.example.com or @business.example.com)
- Reset password in PayPal Developer → Sandbox Accounts

---

## 3. GitHub Secrets Verification

Verify all required secrets are set:

```powershell
gh secret list
```

You should see:
```
NAME                   UPDATED
API_URL                ...
CLOUDFLARE_ACCOUNT_ID  ...
CLOUDFLARE_API_TOKEN   ...
TF_API_TOKEN           ...
```

If any are missing, set them:
```powershell
gh secret set SECRET_NAME
# Then paste the value when prompted
```

---

## 4. Cloudflare Configuration

### Verify Resources Exist

After Terraform runs successfully, you should have:

1. **D1 Database**: `auction-actors-db`
2. **Pages Project**: `auction-actors-frontend`
3. **Worker**: `auction-actors-api`

Check in Cloudflare Dashboard:
- https://dash.cloudflare.com → Workers & Pages

### First Deployment Checklist

After CI/CD runs successfully:

1. ✅ Terraform applies infrastructure
2. ✅ API Worker deploys
3. ✅ Frontend deploys to Pages
4. ✅ Database migrations run
5. ✅ Smoke tests pass

---

## Quick Reference

| Item | Where | What to Set |
|------|-------|-------------|
| TF_API_TOKEN | GitHub Secrets | Terraform Cloud token |
| CLOUDFLARE_API_TOKEN | GitHub Secrets + Terraform Cloud | Your CF API token |
| PayPal Link | Braintree Dashboard | PayPal REST App credentials |

---

## Next Steps

Once all configuration is complete:

1. Push any code change to trigger full CI/CD
2. Watch the Actions tab in GitHub
3. Verify deployment at your Cloudflare Pages URL
4. Test the demo page functionality
