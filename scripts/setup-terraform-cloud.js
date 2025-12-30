#!/usr/bin/env node
/**
 * Setup Terraform Cloud Variables
 * 
 * This script configures the required variables in your Terraform Cloud workspace.
 * Run with: node scripts/setup-terraform-cloud.js
 * 
 * Required environment variables:
 * - TF_API_TOKEN: Your Terraform Cloud API token
 * - CLOUDFLARE_API_TOKEN: Your Cloudflare API token
 */

const https = require('https');

const TF_API_TOKEN = process.env.TF_API_TOKEN;
const CLOUDFLARE_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const ORGANIZATION = 'josejalvarezmterraform';
const WORKSPACE_NAME = 'auction-actors-platform';

if (!TF_API_TOKEN) {
  console.error('❌ TF_API_TOKEN environment variable is required');
  console.log('\nSet it with: $env:TF_API_TOKEN = "your-token"');
  process.exit(1);
}

if (!CLOUDFLARE_API_TOKEN) {
  console.error('❌ CLOUDFLARE_API_TOKEN environment variable is required');
  console.log('\nSet it with: $env:CLOUDFLARE_API_TOKEN = "your-token"');
  process.exit(1);
}

async function apiRequest(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'app.terraform.io',
      port: 443,
      path: `/api/v2${path}`,
      method,
      headers: {
        'Authorization': `Bearer ${TF_API_TOKEN}`,
        'Content-Type': 'application/vnd.api+json',
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          const json = data ? JSON.parse(data) : null;
          if (res.statusCode >= 400) {
            reject(new Error(`API Error ${res.statusCode}: ${JSON.stringify(json)}`));
          } else {
            resolve(json);
          }
        } catch (e) {
          reject(new Error(`Parse error: ${data}`));
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function getWorkspaceId() {
  console.log(`📂 Looking up workspace: ${ORGANIZATION}/${WORKSPACE_NAME}`);
  const result = await apiRequest('GET', `/organizations/${ORGANIZATION}/workspaces/${WORKSPACE_NAME}`);
  return result.data.id;
}

async function createVariable(workspaceId, key, value, sensitive = false, category = 'terraform') {
  console.log(`📝 Creating variable: ${key} (${sensitive ? 'sensitive' : 'visible'})`);
  
  const body = {
    data: {
      type: 'vars',
      attributes: {
        key,
        value,
        category,
        sensitive,
        description: `Auto-configured by setup script`,
      },
      relationships: {
        workspace: {
          data: { id: workspaceId, type: 'workspaces' },
        },
      },
    },
  };

  try {
    await apiRequest('POST', '/vars', body);
    console.log(`   ✅ Created ${key}`);
  } catch (error) {
    if (error.message.includes('already been taken')) {
      console.log(`   ⚠️  ${key} already exists, updating...`);
      // Get existing variable ID and update it
      const vars = await apiRequest('GET', `/workspaces/${workspaceId}/vars`);
      const existingVar = vars.data.find(v => v.attributes.key === key);
      if (existingVar) {
        await apiRequest('PATCH', `/vars/${existingVar.id}`, {
          data: {
            type: 'vars',
            id: existingVar.id,
            attributes: { value, sensitive },
          },
        });
        console.log(`   ✅ Updated ${key}`);
      }
    } else {
      throw error;
    }
  }
}

async function main() {
  console.log('🚀 Setting up Terraform Cloud variables\n');

  try {
    const workspaceId = await getWorkspaceId();
    console.log(`   Found workspace ID: ${workspaceId}\n`);

    // Create the required variable
    await createVariable(workspaceId, 'cloudflare_api_token', CLOUDFLARE_API_TOKEN, true);

    console.log('\n✅ Terraform Cloud configuration complete!');
    console.log('   You can now run Terraform from GitHub Actions.');
  } catch (error) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  }
}

main();
