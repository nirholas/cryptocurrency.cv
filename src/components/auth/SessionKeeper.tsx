/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

"use client";

import { useEffect } from "react";

const RENEW_EVERY_MS = 10 * 60 * 1000;

/** Renews the session cookies while a signed-in page is open. Renders nothing. */
export default function SessionKeeper() {
  useEffect(() => {
    const renew = () => {
      // A failed renewal needs no message: the next page load asks to sign in.
      fetch("/api/auth/refresh", { method: "POST" }).catch(() => {});
    };
    renew();
    const timer = setInterval(renew, RENEW_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  return null;
}
