// Script to add a custom domain to a Cloudflare Worker
// Usage: node scripts/add-custom-domain.js

// Configuration - set via environment variables
const ZONE_ID = process.env.CLOUDFLARE_ZONE_ID;
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const WORKER_NAME = "auction-actors-api";
const CUSTOM_DOMAIN = process.env.CUSTOM_DOMAIN || "api.auction.example.com";

if (!ZONE_ID || !ACCOUNT_ID || !API_TOKEN) {
  console.error("Missing required environment variables:");
  console.error("  CLOUDFLARE_ZONE_ID - Your zone ID");
  console.error("  CLOUDFLARE_ACCOUNT_ID - Your account ID");
  console.error("  CLOUDFLARE_API_TOKEN - API token with Workers:Edit permission");
  process.exit(1);
}

async function addCustomDomain() {
  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/workers/scripts/${WORKER_NAME}/routes`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      pattern: `${CUSTOM_DOMAIN}/*`,
      zone_id: ZONE_ID,
    }),
  });

  const result = await response.json();

  if (result.success) {
    console.log("Custom domain route added successfully!");
    console.log("Route ID:", result.result.id);
  } else {
    console.error("Failed to add route:", result.errors);
  }
}

addCustomDomain().catch(console.error);
