# D1 Database ID
output "d1_database_id" {
  description = "The ID of the D1 database"
  value       = cloudflare_d1_database.auction_db.id
}

# D1 Database Name
output "d1_database_name" {
  description = "The name of the D1 database"
  value       = cloudflare_d1_database.auction_db.name
}

# KV Namespace ID
output "kv_namespace_id" {
  description = "The ID of the Workers KV namespace for sessions"
  value       = cloudflare_workers_kv_namespace.sessions.id
}

# R2 Bucket Name
output "r2_bucket_name" {
  description = "The name of the R2 bucket for images"
  value       = cloudflare_r2_bucket.images.name
}

# Pages Project URL
output "frontend_url" {
  description = "The URL of the deployed frontend"
  value       = "https://${cloudflare_pages_project.frontend.subdomain}.pages.dev"
}

# Workers API URL (will be set manually or via wrangler)
output "api_url" {
  description = "The expected API URL"
  value       = "https://${var.project_name}-api.${var.cloudflare_account_id}.workers.dev"
}
