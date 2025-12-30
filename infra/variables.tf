variable "cloudflare_api_token" {
  description = "Cloudflare API token with Workers, D1, and Pages permissions"
  type        = string
  sensitive   = true
}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID"
  type        = string
  default     = ""
}

variable "project_name" {
  description = "Project name prefix for resources"
  type        = string
  default     = "auction-actors"
}

variable "environment" {
  description = "Deployment environment"
  type        = string
  default     = "production"
}

