'use strict';
// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited

// The one algorithm CIRKS signs and accepts its tokens with (H-12). Verifying
// without naming it lets the token's own header choose among the algorithms
// the key fits, so a future change of key type could open a confusion attack.
// Pinned on both sides, a token signed any other way is refused.
//
// HS256 = HMAC with SHA-256: one shared secret both signs and checks, which is
// why the secrets in .env (JWT_ACCESS_SECRET, JWT_REFRESH_SECRET) must stay
// private: anyone holding one can make tokens for any user.
//
// Exports the name and the option objects to spread into jwt.sign / jwt.verify.
// Used by auth/authController.js (signing) and middleware/authenticate.js
// (checking access tokens); authController also checks refresh tokens with it.
const JWT_ALGORITHM = 'HS256';

module.exports = {
  JWT_ALGORITHM,
  SIGN_OPTIONS: { algorithm: JWT_ALGORITHM },
  VERIFY_OPTIONS: { algorithms: [JWT_ALGORITHM] },
};
