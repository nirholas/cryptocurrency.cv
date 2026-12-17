output "public_ip" {
  value = oci_core_instance.this.public_ip
}

output "site" {
  description = "Answers when the build on the server is done, in 10 to 60 minutes."
  value       = var.domain == "" ? "https://${replace(oci_core_instance.this.public_ip, ".", "-")}.sslip.io" : "https://${var.domain}"
}

output "dns" {
  value = var.domain == "" ? "No DNS needed." : "Create an A record for ${var.domain} with the value ${oci_core_instance.this.public_ip}"
}

output "follow_the_install" {
  value = "ssh ubuntu@${oci_core_instance.this.public_ip} sudo journalctl -fu ccv-install"
}
