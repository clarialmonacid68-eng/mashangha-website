# Developer Certification Profile Design

## Goal
Redesign developer certification so applicants understand which information becomes public, which information is used only for platform review and fulfillment, and why each field is required.

## Scope
- Keep the existing `developer_profiles` table.
- Start using the existing `headline` column for the public one-line positioning statement.
- Keep one representative portfolio case for now.
- Do not collect identity documents, bank cards, or other heavy sensitive material.
- Do not restore starting price.

## Required Certification Information

### Public Profile
Shown in the developer marketplace after approval:
- Display name or brand name.
- One-line positioning statement.
- City.
- Service introduction.
- Skills and technical stack.
- Service scopes.
- Representative portfolio case.

### Review And Fulfillment Information
Visible only in the applicant workspace and admin review context:
- Contact email, WeChat, QQ, or portfolio homepage.
- Payout subject type.
- Payout subject name.
- Confirmation that the applicant follows platform delivery, refund, and dispute rules.

## Page Design
- The application page uses four sections: public profile, service capability, representative work, review and contact.
- Each section explains whether the information is public or platform-only.
- The profile page displays a review status card first, then separates public preview, capability, representative work, and platform-only information.
- Rejected profiles show the rejection reason and a clear resubmit link.

## Implementation Boundaries
- No database migration.
- No RLS or RPC changes.
- Existing submitted profiles remain readable; missing `headline` falls back to `display_name`.
