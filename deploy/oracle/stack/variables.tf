variable "region" {
  type        = string
  description = "Region to create the server in."
}

variable "compartment_ocid" {
  type        = string
  description = "Compartment to create everything in."
}

# Filled in by Resource Manager; the form uses it to list availability domains.
variable "tenancy_ocid" {
  type    = string
  default = ""
}

variable "availability_domain" {
  type        = string
  description = "Try another one if the free shape is out of capacity."
}

variable "name" {
  type    = string
  default = "crypto-news"
}

variable "shape" {
  type        = string
  default     = "VM.Standard.A1.Flex"
  description = "VM.Standard.A1.Flex (Arm) fits the Always Free allowance. VM.Standard.E5.Flex (AMD) is billed, and usually has capacity."
  validation {
    condition     = contains(["VM.Standard.A1.Flex", "VM.Standard.E5.Flex", "VM.Standard.E4.Flex"], var.shape)
    error_message = "Use VM.Standard.A1.Flex, VM.Standard.E5.Flex or VM.Standard.E4.Flex."
  }
}

variable "ocpus" {
  type    = number
  default = 4
}

variable "memory_gb" {
  type    = number
  default = 24
  validation {
    condition     = var.memory_gb >= 8
    error_message = "The site needs at least 8 GB to build."
  }
}

variable "boot_volume_gb" {
  type    = number
  default = 100
}

variable "ssh_public_key" {
  type        = string
  description = "Public key for signing in to the server as the user ubuntu."
}

variable "ssh_source" {
  type        = string
  default     = "0.0.0.0/0"
  description = "Addresses that may connect with SSH, for example 203.0.113.7/32."
}

variable "domain" {
  type        = string
  default     = ""
  description = "Your host name, for example news.example.com. Leave empty to get a working address on sslip.io."
  validation {
    condition     = can(regex("^([A-Za-z0-9-]+\\.)+[A-Za-z0-9-]+$", var.domain)) || var.domain == ""
    error_message = "Give a bare host name such as news.example.com, or leave it empty."
  }
}
