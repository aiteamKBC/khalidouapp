"""Spec 022: job descriptions (pure rules: content, states, page state).

See specs/022-tracker-profile-jd/contracts.md section 5. Nothing here reads the
database or writes logs; job description text never leaves these functions
except as the normalised value the caller stores.
"""
