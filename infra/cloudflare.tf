# Cloudflare Terraform Configuration for Auction Platform
# This file manages Cloudflare Workers deployment via Terraform

terraform {
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.0"
    }
  }
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}

# Variables - set in terraform.tfvars (not committed)
variable "cloudflare_api_token" {
  description = "Cloudflare API token"
  type        = string
  sensitive   = true
}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID"
  type        = string
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID for custom domain"
  type        = string
  default     = ""
}

variable "project_name" {
  description = "Project name for resource naming"
  type        = string
  default     = "auction-platform"
}

variable "github_owner" {
  description = "GitHub repository owner"
  type        = string
}

variable "github_repo" {
  description = "GitHub repository name"
  type        = string
  default     = "auction-platform"
}

variable "custom_domain" {
  description = "Custom domain for the API (optional)"
  type        = string
  default     = ""
}

# D1 Database
resource "cloudflare_d1_database" "auction_db" {
  account_id = var.cloudflare_account_id
  name       = "${var.project_name}-db"
}

# R2 Bucket for images
resource "cloudflare_r2_bucket" "auction_images" {
  account_id = var.cloudflare_account_id
  name       = "${var.project_name}-images"
}

# Workers KV namespace for caching (optional)
resource "cloudflare_workers_kv_namespace" "cache" {
  account_id = var.cloudflare_account_id
  title      = "${var.project_name}-cache"
}

# Output values
output "d1_database_id" {
  value       = cloudflare_d1_database.auction_db.id
  description = "D1 Database ID - add to wrangler.toml"
}

output "r2_bucket_name" {
  value       = cloudflare_r2_bucket.auction_images.name
  description = "R2 Bucket name"
}

output "kv_namespace_id" {
  value       = cloudflare_workers_kv_namespace.cache.id
  description = "KV Namespace ID"
}
