#!/usr/bin/env bash
#
# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# Keep requesting an Oracle Cloud Ampere A1 (Always Free) instance for
# cryptocurrency.cv until the region has capacity, trying every availability
# domain in turn. Popular regions answer "Out of host capacity" for hours or
# days. Runs on your own machine with the OCI CLI. On success it waits for the
# instance to boot, gives it the account's reserved public IP, and prints that
# IP on the last line. The reserved address outlives the instance: to replace
# the server, launch another one under a new NAME with MOVE_IP=1 once it is
# ready to serve, and DNS never has to change.
#
#   OCI_PROFILE=CCV OCI_SUBNET=<ocid from network.sh> SSH_PUBKEY=~/.ssh/ccv.pub \
#     bash deploy/oracle/a1-retry.sh
#
# Required:
#   OCI_PROFILE      ~/.oci/config section of the cryptocurrency.cv account
#   OCI_SUBNET       public subnet ocid (network.sh prints it)
#   SSH_PUBKEY       public key file installed for the `ubuntu` user
# Optional:
#   OCI_COMPARTMENT  compartment ocid (default: the tenancy of the profile)
#   OCI_AD           one availability domain only (default: cycle through all)
#   SHAPE            default VM.Standard.A1.Flex (free). VM.Standard.E5.Flex (AMD)
#                    usually has capacity, but it is billed: it uses up the
#                    trial credit, then money on a Pay As You Go account
#   OCI_IMAGE        image ocid (default: newest Canonical Ubuntu 24.04 for SHAPE)
#   IP_NAME          reserved public IP (default cryptocurrency-cv-ip)
#   MOVE_IP=1        take the reserved IP over from another running instance
#   OCPUS / MEM_GB   size (default 4 / 24, the whole Always Free allowance;
#                    the site needs ~4 GB to run and ~10 GB to build)
#   NAME             display name (default cryptocurrency-cv)
#   BOOT_GB          boot volume size (default 100; 200 GB is free in total)
#   INTERVAL         seconds between attempts (default 120)
#   MAX_TRIES        attempts before giving up (default 5000)
#
# Run only one loop per account: Oracle rate-limits launch calls per tenancy.
# On "Too many requests" this loop waits twice as long before the next attempt.

set -uo pipefail
# shellcheck source=deploy/oracle/oci-env.sh
. "$(dirname "$0")/oci-env.sh" || exit 1

: "${OCI_SUBNET:?set OCI_SUBNET to the subnet ocid (network.sh prints it)}"
: "${SSH_PUBKEY:?set SSH_PUBKEY to your public key file}"
[[ -f "${SSH_PUBKEY}" ]] || { echo "[a1-retry] ${SSH_PUBKEY} not found" >&2; exit 1; }

if [[ -n "${OCI_AD:-}" ]]; then
  ADS=("${OCI_AD}")
else
  mapfile -t ADS < <("${OCI}" iam availability-domain list -c "${COMPARTMENT}" --query 'data[].name' --raw-output | tr -d '[]", ' | grep .)
fi
(( ${#ADS[@]} > 0 )) || { echo "[a1-retry] no availability domains found" >&2; exit 1; }
SHAPE="${SHAPE:-VM.Standard.A1.Flex}"
IMAGE="${OCI_IMAGE:-$("${OCI}" compute image list -c "${COMPARTMENT}" --operating-system 'Canonical Ubuntu' \
  --operating-system-version 24.04 --shape "${SHAPE}" --sort-by TIMECREATED --sort-order DESC \
  --limit 1 --query 'data[0].id' --raw-output 2>/dev/null)}"
[[ "${IMAGE}" == ocid1.image.* ]] || { echo "[a1-retry] no Ubuntu 24.04 image found for ${SHAPE} (set OCI_IMAGE)" >&2; exit 1; }
OCPUS="${OCPUS:-4}"
MEM_GB="${MEM_GB:-24}"
NAME="${NAME:-cryptocurrency-cv}"
BOOT_GB="${BOOT_GB:-100}"
INTERVAL="${INTERVAL:-120}"
MAX_TRIES="${MAX_TRIES:-5000}"
IP_NAME="${IP_NAME:-cryptocurrency-cv-ip}"

existing="$("${OCI}" compute instance list -c "${COMPARTMENT}" --display-name "${NAME}" \
  --query 'data[?"lifecycle-state"!=`TERMINATED` && "lifecycle-state"!=`TERMINATING`] | [0].id' --raw-output 2>/dev/null)"
if [[ "${existing}" == ocid1.instance.* ]]; then
  echo "[a1-retry] ${NAME} already exists: ${existing}"
  id="${existing}"
else
  echo "[a1-retry] ${NAME}: ${SHAPE} ${OCPUS} OCPU / ${MEM_GB} GB, ${REGION}, ADs: ${ADS[*]}, every ${INTERVAL}s"
  id=""
  for i in $(seq 1 "${MAX_TRIES}"); do
    ad="${ADS[$(( (i - 1) % ${#ADS[@]} ))]}"
    out="$("${OCI}" compute instance launch -c "${COMPARTMENT}" --availability-domain "${ad}" \
      --shape "${SHAPE}" --shape-config "{\"ocpus\":${OCPUS},\"memoryInGBs\":${MEM_GB}}" \
      --image-id "${IMAGE}" --subnet-id "${OCI_SUBNET}" --assign-public-ip true --display-name "${NAME}" \
      --boot-volume-size-in-gbs "${BOOT_GB}" --ssh-authorized-keys-file "${SSH_PUBKEY}" \
      --query 'data.id' --raw-output 2>&1)"
    if [[ "${out}" == ocid1.instance.* ]]; then
      echo "$(date -u +%FT%TZ) try ${i} (${ad}): LAUNCHED ${out}"
      id="${out}"
      break
    fi
    msg="$(printf '%s' "${out}" | grep -oE '"message": "[^"]+"' | head -n 1)"
    echo "$(date -u +%FT%TZ) try ${i} (${ad}): ${msg:-$(printf '%s' "${out}" | tail -n 1)}"
    wait="${INTERVAL}"
    [[ "${msg}" == *"Too many requests"* ]] && wait=$((INTERVAL * 2))
    sleep "${wait}"
  done
  [[ -n "${id}" ]] || { echo "[a1-retry] gave up after ${MAX_TRIES} tries" >&2; exit 1; }
fi

"${OCI}" compute instance get --instance-id "${id}" --wait-for-state RUNNING --max-wait-seconds 900 >/dev/null 2>&1 \
  || echo "[a1-retry] instance is not RUNNING yet; check it in the console" >&2

# --- reserved public IP ---------------------------------------------------------
vnic="$("${OCI}" compute instance list-vnics --instance-id "${id}" --query 'data[0].id' --raw-output 2>/dev/null)"
ip="$("${OCI}" compute instance list-vnics --instance-id "${id}" --query 'data[0]."public-ip"' --raw-output 2>/dev/null)"
private="$("${OCI}" network private-ip list --vnic-id "${vnic}" --query 'data[0].id' --raw-output 2>/dev/null)"
pubip() { "${OCI}" network public-ip "$@" 2>/dev/null; }
reserved="$(pubip list -c "${COMPARTMENT}" --scope REGION --lifetime RESERVED --all \
  --query "data[?\"display-name\"=='${IP_NAME}'] | [0].id" --raw-output)"
if [[ "${reserved}" != ocid1.publicip.* ]]; then
  reserved="$(pubip create -c "${COMPARTMENT}" --lifetime RESERVED --display-name "${IP_NAME}" \
    --wait-for-state AVAILABLE --query 'data.id' --raw-output | grep -oE 'ocid1\.publicip\.[^"[:space:]]+' | head -n 1)"
fi
if [[ "${reserved}" == ocid1.publicip.* && "${private}" == ocid1.privateip.* ]]; then
  address="$(pubip get --public-ip-id "${reserved}" --query 'data."ip-address"' --raw-output)"
  holder="$(pubip get --public-ip-id "${reserved}" --query 'data."assigned-entity-id"' --raw-output)"
  if [[ "${holder}" == "${private}" ]]; then
    ip="${address}"
  elif [[ "${holder}" == ocid1.* && "${MOVE_IP:-0}" != 1 ]]; then
    echo "[a1-retry] ${address} still belongs to another instance; run again with MOVE_IP=1 to switch visitors to this one" >&2
  else
    # An address can only be assigned to a private IP that has none.
    current="$(pubip get --private-ip-id "${private}" --query 'data.id' --raw-output)"
    [[ "${current}" == ocid1.publicip.* ]] && pubip delete --public-ip-id "${current}" --force --wait-for-state TERMINATED >/dev/null
    if pubip update --public-ip-id "${reserved}" --private-ip-id "${private}" --force --wait-for-state ASSIGNED >/dev/null; then
      ip="${address}"
      echo "[a1-retry] reserved address ${ip} assigned"
    else
      echo "[a1-retry] could not assign ${address}; using a temporary address" >&2
      ip="$(pubip create -c "${COMPARTMENT}" --lifetime EPHEMERAL --private-ip-id "${private}" \
        --wait-for-state ASSIGNED --query 'data."ip-address"' --raw-output | tail -n 1)"
    fi
  fi
else
  echo "[a1-retry] no reserved address available; ${ip} changes if this instance is replaced" >&2
fi
echo "[a1-retry] instance ${id}"
echo "${ip}"
