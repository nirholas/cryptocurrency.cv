#!/usr/bin/env bash
#
# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# Create the network a fresh Oracle Cloud account needs before it can launch
# the cryptocurrency.cv server: a VCN, an internet gateway, a default route to
# it, a security list that admits ssh, HTTP and HTTPS (TCP 443 and UDP 443 for
# HTTP/3), and one public subnet. Runs on your own machine with the OCI CLI.
# Safe to run again: everything is looked up by name before it is created.
#
#   OCI_PROFILE=CCV bash deploy/oracle/network.sh
#
# Prints the subnet ocid on the last line, for a1-retry.sh.
#
# Optional:
#   OCI_COMPARTMENT  compartment ocid (default: the tenancy of the profile)
#   NAME             name prefix (default cryptocurrency-cv)
#   SSH_SOURCE       CIDR allowed to reach port 22 (default 0.0.0.0/0)

set -euo pipefail
# shellcheck source=deploy/oracle/oci-env.sh
. "$(dirname "$0")/oci-env.sh"

NAME="${NAME:-cryptocurrency-cv}"
SSH_SOURCE="${SSH_SOURCE:-0.0.0.0/0}"
log() { printf '[network] %s\n' "$*" >&2; }

first() { # first ocid a list query returns, or nothing
  local id
  id="$("${OCI}" "$@" --all --query 'data[0].id' --raw-output 2>/dev/null || true)"
  [[ "${id}" == ocid1.* ]] && printf '%s' "${id}"
  return 0
}

log "account profile ${OCI_PROFILE}, region ${REGION}, compartment ${COMPARTMENT}"

VCN="$(first network vcn list -c "${COMPARTMENT}" --display-name "${NAME}-vcn" --lifecycle-state AVAILABLE)"
if [[ -z "${VCN}" ]]; then
  VCN="$("${OCI}" network vcn create -c "${COMPARTMENT}" --display-name "${NAME}-vcn" \
    --cidr-blocks '["10.0.0.0/16"]' --dns-label ccv --wait-for-state AVAILABLE \
    --query 'data.id' --raw-output)"
  log "created VCN ${VCN}"
else
  log "VCN exists: ${VCN}"
fi

IGW="$(first network internet-gateway list -c "${COMPARTMENT}" --vcn-id "${VCN}" --display-name "${NAME}-igw")"
if [[ -z "${IGW}" ]]; then
  IGW="$("${OCI}" network internet-gateway create -c "${COMPARTMENT}" --vcn-id "${VCN}" \
    --display-name "${NAME}-igw" --is-enabled true --wait-for-state AVAILABLE \
    --query 'data.id' --raw-output)"
  log "created internet gateway ${IGW}"
else
  log "internet gateway exists: ${IGW}"
fi

RT="$("${OCI}" network vcn get --vcn-id "${VCN}" --query 'data."default-route-table-id"' --raw-output)"
"${OCI}" network route-table update --rt-id "${RT}" --force \
  --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"${IGW}\"}]" \
  >/dev/null
log "default route -> internet gateway"

tcp() { printf '{"source":"%s","protocol":"6","isStateless":false,"tcpOptions":{"destinationPortRange":{"min":%s,"max":%s}}}' "$1" "$2" "$2"; }
INGRESS="[$(tcp "${SSH_SOURCE}" 22),$(tcp 0.0.0.0/0 80),$(tcp 0.0.0.0/0 443),"
INGRESS+='{"source":"0.0.0.0/0","protocol":"17","isStateless":false,"udpOptions":{"destinationPortRange":{"min":443,"max":443}}},'
INGRESS+='{"source":"0.0.0.0/0","protocol":"1","isStateless":false,"icmpOptions":{"type":3,"code":4}},'
INGRESS+='{"source":"10.0.0.0/16","protocol":"1","isStateless":false,"icmpOptions":{"type":3}}]'
SL="$("${OCI}" network vcn get --vcn-id "${VCN}" --query 'data."default-security-list-id"' --raw-output)"
"${OCI}" network security-list update --security-list-id "${SL}" --force \
  --ingress-security-rules "${INGRESS}" \
  --egress-security-rules '[{"destination":"0.0.0.0/0","protocol":"all","isStateless":false}]' \
  >/dev/null
log "security list: ssh from ${SSH_SOURCE}; 80, 443 and 443/udp from anywhere"

SUBNET="$(first network subnet list -c "${COMPARTMENT}" --vcn-id "${VCN}" --display-name "${NAME}-public" --lifecycle-state AVAILABLE)"
if [[ -z "${SUBNET}" ]]; then
  SUBNET="$("${OCI}" network subnet create -c "${COMPARTMENT}" --vcn-id "${VCN}" \
    --display-name "${NAME}-public" --cidr-block 10.0.0.0/24 --dns-label pub \
    --route-table-id "${RT}" --security-list-ids "[\"${SL}\"]" \
    --wait-for-state AVAILABLE --query 'data.id' --raw-output)"
  log "created subnet ${SUBNET}"
else
  log "subnet exists: ${SUBNET}"
fi

printf '%s\n' "${SUBNET}"
