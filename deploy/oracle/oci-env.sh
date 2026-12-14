# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# Sourced by network.sh and a1-retry.sh. Selects the OCI CLI profile for the
# cryptocurrency.cv Oracle account and refuses to run without one, so these
# scripts never create anything in whichever tenancy happens to be DEFAULT.
#
#   OCI_PROFILE   section of ~/.oci/config for this account (required)
#   OCI_CONFIG    config file (default ~/.oci/config)
#   OCI_CLI       oci binary (default: oci on PATH)

OCI="${OCI_CLI:-oci}"
OCI_CONFIG="${OCI_CONFIG:-${HOME}/.oci/config}"
command -v "${OCI}" >/dev/null || { echo "OCI CLI not found (set OCI_CLI)" >&2; exit 1; }
[[ -f "${OCI_CONFIG}" ]] || { echo "${OCI_CONFIG} not found" >&2; exit 1; }
: "${OCI_PROFILE:?set OCI_PROFILE to the ~/.oci/config section of the cryptocurrency.cv account}"
grep -q "^\[${OCI_PROFILE}\]" "${OCI_CONFIG}" || { echo "no [${OCI_PROFILE}] section in ${OCI_CONFIG}" >&2; exit 1; }

export OCI_CLI_PROFILE="${OCI_PROFILE}" OCI_CLI_CONFIG_FILE="${OCI_CONFIG}"
export OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING=True SUPPRESS_LABEL_WARNING=True

# Value of a key inside this profile's section of the config file.
oci_profile_value() {
  awk -v s="[${OCI_PROFILE}]" -v k="$1" '
    $0 == s { in_s = 1; next }
    /^\[/   { in_s = 0 }
    in_s && $0 ~ "^[ \t]*" k "[ \t]*=" { sub(/^[^=]*=[ \t]*/, ""); print; exit }
  ' "${OCI_CONFIG}"
}

TENANCY="$(oci_profile_value tenancy)"
[[ "${TENANCY}" == ocid1.tenancy.* ]] || { echo "[${OCI_PROFILE}] has no tenancy ocid" >&2; exit 1; }
COMPARTMENT="${OCI_COMPARTMENT:-${TENANCY}}"
REGION="$(oci_profile_value region)"
