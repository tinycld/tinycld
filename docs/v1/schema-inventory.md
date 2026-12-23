# Schema inventory

This document shows how much schema conversion each package and each core area has. The queries are in `schema-inventory.sql`.

Query: `@migrations` in `schema-inventory.sql` (the freshness counts). The other header values come from the comment block "Shell commands" at the top of that file.

- **Source:** `tinycld/server/pb_data/data.db` of the checkout on `main`, read-only, on 2026-12-21.
- **Commits of the checkouts:** tinycld `0f72c64c`, books `1def4cb2`, mail `e6d0063`, drive `0410f6e`, boards `b1ac4f8`, text `38ec152`, calc `4c0f5c1`, calendar `92d4692`, contacts `84b73d8`.
- **Freshness:** the database is newer than the source by 2 migrations. `_migrations` has 288 rows: 8 are PocketBase system migrations in Go, and 280 are JS migrations. The migration directories (`*/pb-migrations/` and `tinycld/core/server/pb_migrations/`) have 278 files. The 2 extra names are `2090000100_forms_stub_widgets.js` and `2090000200_forms_stub_orders.js`. A test script (`tinycld/tests/scripts/scaffold-forms-host-stub.ts`) makes them for a test package. No file name is in the source only. The count of files, the source-only check and the commits come from the shell commands at the top of `schema-inventory.sql`. The check does not find an edit in place of an applied migration.

## Summary

Query: `@all_types`, `@owner_totals`, `@field_types` in `schema-inventory.sql`.

| Type | All collections | Not system | Product |
|---|---|---|---|
| auth | 2 | 1 | 1 |
| base | 171 | 167 | 164 |
| view | 12 | 12 | 12 |

"Product" does not include the 3 collections of the test package `forms-stub`. All totals below are product totals.

| Owner | Collections | base | auth | view | Fields | Indexes | Unique indexes |
|---|---|---|---|---|---|---|---|
| core | 43 | 42 | 1 | 0 | 412 | 74 | 33 |
| boards | 19 | 19 | 0 | 0 | 212 | 51 | 12 |
| books | 91 | 79 | 0 | 12 | 1401 | 334 | 44 |
| calc | 1 | 1 | 0 | 0 | 12 | 4 | 0 |
| calendar | 4 | 4 | 0 | 0 | 40 | 10 | 3 |
| contacts | 1 | 1 | 0 | 0 | 14 | 5 | 1 |
| drive | 5 | 5 | 0 | 0 | 60 | 19 | 5 |
| mail | 12 | 12 | 0 | 0 | 141 | 28 | 12 |
| text | 1 | 1 | 0 | 0 | 15 | 5 | 0 |
| forms-stub (test) (not converted) | 3 | 3 | 0 | 0 | 24 | 0 | 0 |
| **Total (product)** | 177 | 164 | 1 | 12 | 2307 | 530 | 110 |

`google-takeout-import` has no collections. The index counts do not include the full-text search tables, which are not in `_collections`.

Fields by type and owner:

| Type | core | boards | books | calc | calendar | contacts | drive | mail | text | Total |
|---|---|---|---|---|---|---|---|---|---|---|
| autodate | 71 | 32 | 151 | 2 | 8 | 2 | 10 | 22 | 2 | 300 |
| bool | 24 | 11 | 41 | 0 | 2 | 1 | 3 | 16 | 0 | 98 |
| date | 15 | 13 | 32 | 1 | 4 | 1 | 4 | 5 | 2 | 77 |
| editor | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 2 |
| email | 2 | 0 | 9 | 0 | 0 | 1 | 0 | 0 | 0 | 12 |
| file | 3 | 1 | 4 | 0 | 0 | 0 | 4 | 4 | 0 | 16 |
| json | 31 | 1 | 28 | 0 | 1 | 0 | 2 | 10 | 0 | 73 |
| number | 20 | 34 | 248 | 2 | 1 | 0 | 5 | 15 | 0 | 325 |
| password | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| relation | 40 | 52 | 307 | 3 | 5 | 1 | 14 | 28 | 3 | 453 |
| select | 22 | 14 | 77 | 0 | 3 | 0 | 4 | 7 | 0 | 127 |
| text | 181 | 53 | 502 | 4 | 15 | 7 | 14 | 34 | 8 | 818 |
| url | 1 | 1 | 2 | 0 | 1 | 0 | 0 | 0 | 0 | 5 |

Owner rules and exceptions:

- A collection is owned by a package if its name starts with the slug of the package. All other collections are core.
- `contacts` is owned by the `contacts` package. Its name is the slug.
- `comment_mentions` is core, but a package migration made it first (`drive/pb-migrations/1781000000_create_comment_mentions.js`). Core makes it if it is absent (`1985000003_create_comment_mentions_if_absent.js`).
- `users` is core. PocketBase makes it; core migrations add fields.
- `forms_stub_widgets`, `forms_stub_orders` and `forms_stub_order_lines` belong to the test package `forms-stub`. They are not core and not part of the product. They are not converted: the totals do not include them. v1 needs a test package only if the core forms tests keep one.

## System collections

Query: `@system_collections` in `schema-inventory.sql`.

5 collections are PocketBase system collections. They are not in `## Collections`. Replacements:

The Ferrobase tables are in `crates/ferrobase-auth/src/schema.rs` at commit `9d72e487`.

| Collection | In Ferrobase |
|---|---|
| `_authOrigins` | not decided |
| `_externalAuths` | Ferrobase auth owns the provider links (`_oauth_identities`) |
| `_mfas` | Ferrobase second factor (core-go-triage.md, `mfa`) |
| `_otps` | Ferrobase auth owns the email codes (`_otp`) |
| `_superusers` | the `superuser` field of Ferrobase `users` (design section 6) |

## Collections

Query: `@collections` in `schema-inventory.sql`.

How to read the last column:

- `multi`: a relation, select or file field that holds more than one value (the type and `maxSelect` are shown).
- `file`: a file field.
- `number`: a `number` field. `(int)` means that PocketBase accepts integers only. `(check)` means that PocketBase does not limit the value to integers: the lane reads the code and selects `int` or `real`.
- `editor`, `password`: a field of that PocketBase type.
- `view`: a view collection.

| Collection | Owner (core area or package) | Type | Fields | Rows that need a recipe |
|---|---|---|---|---|
| `app_passwords` | core | base | 7 | - |
| `audit_logs` | core | base | 13 | - |
| `automation_catalog` | core | base | 9 | - |
| `autoupgrade_state` | core | base | 11 | - |
| `backups` | core | base | 17 | number: bytes (check), uploaded_bytes (check) |
| `classifications` | core | base | 16 | number: confidence (check), cost_usd (check) |
| `classifier_labels` | core | base | 8 | number: order (check) |
| `classifier_usage` | core | base | 4 | number: cost_usd (check), calls (check) |
| `comment_mentions` | core | base | 8 | - |
| `demo_leads` | core | base | 7 | - |
| `form_publications` | core | base | 11 | number: retention_days (int), max_upload_mb (int) |
| `form_submission_files` | core | base | 8 | file: file; number: size (int) |
| `form_submissions` | core | base | 8 | - |
| `forms` | core | base | 10 | number: order (check) |
| `group_members` | core | base | 5 | - |
| `groups` | core | base | 5 | - |
| `invite_tokens` | core | base | 9 | - |
| `label_assignments` | core | base | 7 | - |
| `labels` | core | base | 6 | - |
| `mfa_totp` | core | base | 9 | number: recovery_remaining (int), last_step (int) |
| `notifications` | core | base | 12 | - |
| `oauth_clients` | core | base | 9 | - |
| `oauth_grants` | core | base | 15 | - |
| `org_branding` | core | base | 6 | file: logo |
| `org_pkg_access` | core | base | 6 | - |
| `passkeys` | core | base | 8 | - |
| `pkg_bad_bundle` | core | base | 8 | number: reports (check) |
| `pkg_build` | core | base | 17 | number: migrations_applied (check) |
| `pkg_install_log` | core | base | 20 | editor: log |
| `pkg_registry` | core | base | 15 | number: nav_order (check) |
| `pkg_terms` | core | base | 6 | - |
| `pkg_terms_decisions` | core | base | 6 | - |
| `push_subscriptions` | core | base | 9 | - |
| `realtime_doc_checkpoints` | core | base | 8 | number: epoch (int) |
| `report_shares` | core | base | 7 | - |
| `reports` | core | base | 13 | number: shipped_revision (int) |
| `rule_runs` | core | base | 12 | number: duration_ms (check) |
| `rules` | core | base | 13 | number: order (check) |
| `settings` | core | base | 6 | - |
| `system_settings` | core | base | 7 | - |
| `user_preferences` | core | base | 7 | - |
| `users` | core | auth | 20 | file: avatar; password: password |
| `webhook_deliveries` | core | base | 4 | - |
| `boards_activity` | boards | base | 8 | - |
| `boards_attachments` | boards | base | 10 | file: file; number: size (check) |
| `boards_card_links` | boards | base | 6 | - |
| `boards_card_reactions` | boards | base | 6 | - |
| `boards_card_watchers` | boards | base | 5 | - |
| `boards_cards` | boards | base | 36 | multi: assignees (relation, 20), labels (relation, 20); number: checklist_total (check), checklist_done (check), comment_count (check), attachment_count (check), number (int), estimate (int), subtask_total (check), subtask_done (check) |
| `boards_checklist_items` | boards | base | 8 | - |
| `boards_comment_reactions` | boards | base | 7 | - |
| `boards_comments` | boards | base | 9 | - |
| `boards_epics` | boards | base | 11 | number: points_total (check), points_done (check) |
| `boards_labels` | boards | base | 6 | - |
| `boards_lists` | boards | base | 8 | number: wip_limit (int) |
| `boards_pr_links` | boards | base | 14 | number: number (check) |
| `boards_project_members` | boards | base | 8 | - |
| `boards_project_repos` | boards | base | 6 | - |
| `boards_projects` | boards | base | 18 | number: next_number (int), auto_archive_days (int), sprint_length_days (int), next_sprint_number (int), aging_days (int) |
| `boards_share_links` | boards | base | 14 | number: download_count (int), day_download_count (int) |
| `boards_sprint_snapshots` | boards | base | 9 | number: scope_count (check), scope_points (check), done_count (check), done_points (check) |
| `boards_sprints` | boards | base | 23 | number: number (int), card_total (check), card_done (check), points_total (check), points_done (check), committed_count (check), committed_points (check), completed_count (check), completed_points (check), rolled_count (check) |
| `books_access` | books | view | 8 | view |
| `books_account_balances` | books | base | 10 | number: debit_total (int), credit_total (int) |
| `books_accounts` | books | base | 14 | - |
| `books_admins` | books | base | 4 | - |
| `books_attachments` | books | base | 13 | file: file, thumbnail; number: size (int) |
| `books_audit_log` | books | view | 16 | view |
| `books_bank_categorizations` | books | base | 13 | - |
| `books_bank_connections` | books | base | 8 | - |
| `books_bank_file_contents` | books | base | 7 | number: columns (int) |
| `books_bank_files` | books | base | 14 | file: file; number: size (int), statement_balance (int) |
| `books_bank_imports` | books | base | 18 | number: date_column (int), description_column (int), amount_column (int), money_in_column (int), money_out_column (int), imported (int), duplicates (int) |
| `books_bank_match_lines` | books | base | 9 | number: amount (int) |
| `books_bank_match_suggestions` | books | view | 8 | view; number: days_apart (int) |
| `books_bank_matches` | books | base | 8 | multi: lines (relation, 50) |
| `books_bank_transactions` | books | base | 16 | number: line (int), amount (int) |
| `books_bill_lines` | books | base | 14 | number: quantity (check), rate (int), amount (int), position (int) |
| `books_bill_payment_lines` | books | base | 8 | number: amount (int), position (int) |
| `books_bill_payments` | books | base | 22 | number: sequence (int), total (int) |
| `books_bills` | books | base | 30 | number: sequence (int), subtotal (int), total (int), balance (int), revision (int) |
| `books_bin_stock` | books | base | 5 | number: quantity (check) |
| `books_bin_transfers` | books | base | 9 | number: quantity (check) |
| `books_bins` | books | base | 8 | - |
| `books_book_members` | books | base | 6 | - |
| `books_books` | books | base | 10 | multi: copy_kinds (select, 3); number: sort (int) |
| `books_bundle_items` | books | base | 8 | number: quantity (check), position (int) |
| `books_cash_basis_balances` | books | base | 10 | number: debit_total (int), credit_total (int) |
| `books_cash_basis_lines` | books | base | 24 | number: debit (int), credit (int), position (int) |
| `books_cash_basis_tax_lines` | books | base | 18 | number: rate_ppm (int), gross_amount (int), taxable_amount (int), amount (int), position (int) |
| `books_close_overrides` | books | base | 8 | - |
| `books_credit_memo_applications` | books | base | 9 | number: amount (int) |
| `books_credit_memo_lines` | books | base | 14 | number: quantity (check), rate (int), percent_ppm (int), amount (int), position (int) |
| `books_credit_memo_tax_lines` | books | base | 15 | number: rate_ppm (int), gross_amount (int), taxable_amount (int), amount (int), position (int) |
| `books_credit_memos` | books | base | 32 | number: sequence (int), subtotal (int), tax_total (int), total (int), balance (int), applied (int), revision (int) |
| `books_customers` | books | base | 27 | - |
| `books_deposit_items` | books | base | 19 | number: position (int), amount (int) |
| `books_deposit_lines` | books | base | 11 | number: amount (int), position (int) |
| `books_deposits` | books | base | 22 | number: sequence (int), total (int), items_total (int), lines_total (int) |
| `books_doc_sequences` | books | base | 7 | number: next_number (int) |
| `books_document_sends` | books | base | 14 | - |
| `books_estimate_lines` | books | base | 14 | number: quantity (check), rate (int), percent_ppm (int), amount (int), position (int) |
| `books_estimate_public` | books | view | 15 | view; number: total (int) |
| `books_estimate_responses` | books | base | 8 | - |
| `books_estimates` | books | base | 27 | number: sequence (int), subtotal (int), tax_total (int), total (int), revision (int) |
| `books_expense_lines` | books | base | 13 | number: quantity (check), rate (int), amount (int), position (int) |
| `books_expenses` | books | base | 27 | number: sequence (int), subtotal (int), total (int), revision (int) |
| `books_inventory_adjustment_lines` | books | base | 12 | number: quantity (check), value (int), position (int), posted_value (int) |
| `books_inventory_adjustments` | books | base | 23 | number: sequence (int), value_change (int) |
| `books_invoice_due_totals` | books | view | 5 | view; number: balance (int), count (int) |
| `books_invoice_lines` | books | base | 14 | number: quantity (check), rate (int), percent_ppm (int), amount (int), position (int) |
| `books_invoice_public` | books | view | 18 | view; number: total (int), balance (int), written_off (int), credited (int) |
| `books_invoice_tax_lines` | books | base | 15 | number: rate_ppm (int), taxable_amount (int), amount (int), position (int), gross_amount (int) |
| `books_invoices` | books | base | 35 | number: sequence (int), subtotal (int), tax_total (int), total (int), written_off (int), revision (int), balance (int) |
| `books_journal_entries` | books | base | 25 | number: sequence (int), total (int), revision (int) |
| `books_journal_lines` | books | base | 19 | number: debit (int), credit (int), position (int) |
| `books_party_balances` | books | view | 5 | view; number: balance (int) |
| `books_party_contacts` | books | base | 11 | - |
| `books_payable_items` | books | base | 15 | number: debit (int), credit (int), item_seq (int) |
| `books_payment_applications` | books | base | 8 | number: amount (int), position (int) |
| `books_payment_day_totals` | books | view | 5 | view; number: amount (int), count (int) |
| `books_payments` | books | base | 25 | number: sequence (int), amount (int), applied (int), credited (int) |
| `books_products` | books | base | 33 | number: price (int), cost (int), reorder_point (check), opening_quantity (check), opening_value (int), quantity_on_hand (check), stock_value (int), quantity_on_po (check) |
| `books_purchase_order_lines` | books | base | 17 | number: quantity (check), rate (int), amount (int), position (int), received (check), billed (int), open_quantity (check), open_amount (int) |
| `books_purchase_orders` | books | base | 26 | number: sequence (int), subtotal (int), total (int), open_amount (int), revision (int) |
| `books_receivable_items` | books | base | 15 | number: debit (int), credit (int), item_seq (int) |
| `books_reconcile_lines` | books | view | 18 | view; number: debit (int), credit (int), sequence (int) |
| `books_reconciled_lines` | books | view | 12 | view; number: debit (int), credit (int), position (check) |
| `books_reconciliation_lines` | books | base | 12 | number: debit (int), credit (int) |
| `books_reconciliations` | books | base | 21 | number: statement_balance (int), statement_out (int), statement_in (int), beginning_balance (int), cleared_out (int), cleared_in (int), cleared_out_count (int), cleared_in_count (int) |
| `books_refund_receipt_credits` | books | base | 8 | number: amount (int), position (int) |
| `books_refund_receipt_lines` | books | base | 14 | number: quantity (check), rate (int), percent_ppm (int), amount (int), position (int) |
| `books_refund_receipt_sale_lines` | books | view | 14 | view; number: quantity (check), rate (int), percent_ppm (int), amount (int), position (int) |
| `books_refund_receipt_tax_lines` | books | base | 15 | number: rate_ppm (int), gross_amount (int), taxable_amount (int), amount (int), position (int) |
| `books_refund_receipts` | books | base | 34 | number: sequence (int), subtotal (int), tax_total (int), total (int), revision (int) |
| `books_sales_receipt_lines` | books | base | 14 | number: quantity (check), rate (int), percent_ppm (int), amount (int), position (int) |
| `books_sales_receipt_tax_lines` | books | base | 15 | number: rate_ppm (int), taxable_amount (int), amount (int), position (int), gross_amount (int) |
| `books_sales_receipts` | books | base | 32 | number: sequence (int), subtotal (int), tax_total (int), total (int), revision (int) |
| `books_settings` | books | base | 24 | file: logo; number: fiscal_year_start_month (int), threshold_1099 (int), logo_size (int) |
| `books_sidebar_shortcuts` | books | base | 6 | - |
| `books_statements` | books | base | 16 | number: sequence (int), balance (int) |
| `books_stock_layers` | books | base | 11 | number: quantity (check), value (int), position (int) |
| `books_stock_moves` | books | base | 24 | number: seq (int), quantity (check), given_value (int), value (int), posted_value (int), quantity_after (check), value_after (int) |
| `books_tax_agencies` | books | base | 9 | - |
| `books_tax_rates` | books | base | 13 | multi: components (relation, 10); number: rate_ppm (int) |
| `books_undeposited_items` | books | view | 16 | view; number: amount (int) |
| `books_vendor_credit_applications` | books | base | 9 | number: amount (int) |
| `books_vendor_credit_lines` | books | base | 13 | number: quantity (check), rate (int), amount (int), position (int) |
| `books_vendor_credits` | books | base | 26 | number: sequence (int), subtotal (int), total (int), balance (int), revision (int) |
| `books_vendor_refund_lines` | books | base | 8 | number: amount (int), position (int) |
| `books_vendor_refunds` | books | base | 23 | number: sequence (int), amount (int) |
| `books_vendors` | books | base | 27 | - |
| `books_write_offs` | books | base | 21 | number: sequence (int), amount (int) |
| `calc_comments` | calc | base | 12 | number: row (check), col (check) |
| `calendar_calendars` | calendar | base | 9 | - |
| `calendar_event_guests` | calendar | base | 5 | - |
| `calendar_events` | calendar | base | 19 | number: reminder (check) |
| `calendar_members` | calendar | base | 7 | - |
| `contacts` | contacts | base | 14 | editor: notes |
| `drive_item_state` | drive | base | 8 | - |
| `drive_item_versions` | drive | base | 15 | multi: editors (relation, 999); file: file, yjs_state; number: version_number (check), size (check) |
| `drive_items` | drive | base | 16 | file: file, thumbnail; number: size (check) |
| `drive_share_links` | drive | base | 13 | number: download_count (check), day_download_count (int) |
| `drive_shares` | drive | base | 8 | - |
| `mail_addresses` | mail | base | 10 | - |
| `mail_correspondents` | mail | base | 4 | - |
| `mail_domains` | mail | base | 17 | multi: coverage_groups (relation, 999); number: rank (int) |
| `mail_folder_counts` | mail | base | 15 | number: inbox (int), inbox_total (int), archive (int), drafts (int), sent (int), starred (int), trash (int), spam (int), total (int) |
| `mail_identities` | mail | base | 10 | multi: hidden_address_views (relation, 999) |
| `mail_imap_mailbox_state` | mail | base | 6 | number: uid_validity (check), uid_next (check) |
| `mail_mailbox_aliases` | mail | base | 5 | - |
| `mail_mailbox_members` | mail | base | 7 | - |
| `mail_mailboxes` | mail | base | 9 | - |
| `mail_messages` | mail | base | 34 | multi: attachments (file, 20), attachment_thumbnails (file, 20); file: body_html, attachments, raw_headers, attachment_thumbnails; number: imap_uid (check), total_size (check) |
| `mail_thread_state` | mail | base | 12 | - |
| `mail_threads` | mail | base | 12 | number: message_count (check) |
| `text_comments` | text | base | 15 | - |
| `forms_stub_order_lines` | forms-stub (test) | base | 9 | not converted |
| `forms_stub_orders` | forms-stub (test) | base | 7 | not converted |
| `forms_stub_widgets` | forms-stub (test) | base | 8 | not converted |

The core area of each core collection is in `## Core collections by area`.

## Recipe demand

Query: `@recipes` in `schema-inventory.sql`.

The recipes are the headings of `CONVERSION.md`. A "place" is one item that the unit column names.

| Recipe | Unit | core | boards | books | calc | calendar | contacts | drive | mail | text | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PocketBase rule to rule expression | rule strings | 138 | 85 | 341 | 5 | 17 | 5 | 25 | 43 | 5 | 664 |
| View collection | view collections | 0 | 0 | 12 | 0 | 0 | 0 | 0 | 0 | 0 | 12 |
| Multi-value field | fields | 0 | 2 | 3 | 0 | 0 | 0 | 1 | 4 | 0 | 10 |
| File field | fields | 3 | 1 | 4 | 0 | 0 | 0 | 4 | 4 | 0 | 16 |
| Date and number fields | date fields | 15 | 13 | 32 | 1 | 4 | 1 | 4 | 5 | 2 | 77 |
| Date and number fields | autodate fields | 71 | 32 | 148 | 2 | 8 | 2 | 10 | 22 | 2 | 297 |
| Date and number fields | number fields | 20 | 34 | 225 | 2 | 1 | 0 | 5 | 15 | 0 | 302 |
| Date and number fields | date, autodate, number fields in views | 0 | 0 | 26 | 0 | 0 | 0 | 0 | 0 | 0 | 26 |
| Ids | id fields (tables) | 43 | 19 | 79 | 1 | 4 | 1 | 5 | 12 | 1 | 165 |
| Ids | relation fields (tables) | 40 | 52 | 286 | 3 | 5 | 1 | 14 | 28 | 3 | 432 |
| Ids | id and relation fields in views | 0 | 0 | 33 | 0 | 0 | 0 | 0 | 0 | 0 | 33 |

The schema cannot show the demand for these recipes, so they are not counted: "pbtsdb query to the Ferrobase adapter", "Mutation", "Go hook to TS hook", "Go route to route or RPC", "Cron to job", "Registry registration", "Seed", "e2e helper".

Notes:

- A rule that is `NULL` (superuser only) is not counted. An empty rule (public) is counted.
- `autodate` is a PocketBase type for a field that the server sets. Ferrobase has `date`.
- "Ids" also applies to ids inside `json` and `text` fields. The schema does not show them.

### Rule strings

Query: `@rules`, `@long_rules` in `schema-inventory.sql`.

| Owner | Rules | Public (empty) | Longer than 200 characters | Longest |
|---|---|---|---|---|
| core | 138 | 2 | 28 | 563 |
| boards | 85 | 0 | 67 | 846 |
| books | 341 | 0 | 331 | 1753 |
| calc | 5 | 0 | 0 | 193 |
| calendar | 17 | 0 | 7 | 260 |
| contacts | 5 | 0 | 0 | 58 |
| drive | 25 | 0 | 6 | 608 |
| mail | 43 | 0 | 2 | 484 |
| text | 5 | 0 | 3 | 388 |
| forms-stub (test) | not converted | not converted | not converted | not converted |
| **Total (product)** | 664 | 2 | 444 | 1753 |

Collections with a rule longer than 200 characters (number of such rules, longest):

- **core:** `app_passwords` (3, 267), `classifier_labels` (3, 328), `comment_mentions` (1, 563), `forms` (2, 450), `label_assignments` (1, 334), `labels` (3, 328), `mfa_totp` (2, 267), `passkeys` (4, 267), `report_shares` (5, 236), `rules` (1, 317), `users` (3, 236)
- **boards:** `boards_activity` (2, 416), `boards_attachments` (5, 431), `boards_card_links` (4, 846), `boards_card_reactions` (3, 416), `boards_cards` (5, 657), `boards_checklist_items` (5, 416), `boards_comment_reactions` (3, 416), `boards_comments` (5, 492), `boards_epics` (5, 416), `boards_labels` (5, 416), `boards_lists` (5, 416), `boards_pr_links` (3, 441), `boards_project_members` (3, 516), `boards_project_repos` (3, 306), `boards_projects` (3, 403), `boards_share_links` (1, 265), `boards_sprint_snapshots` (2, 416), `boards_sprints` (5, 416)
- **books:** `books_access` (2, 256), `books_account_balances` (2, 295), `books_accounts` (5, 324), `books_attachments` (4, 295), `books_audit_log` (2, 418), `books_bank_categorizations` (4, 326), `books_bank_connections` (5, 324), `books_bank_file_contents` (2, 295), `books_bank_files` (4, 535), `books_bank_imports` (3, 329), `books_bank_match_lines` (2, 295), `books_bank_match_suggestions` (2, 295), `books_bank_matches` (4, 295), `books_bank_transactions` (3, 807), `books_bill_lines` (5, 304), `books_bill_payment_lines` (3, 295), `books_bill_payments` (4, 736), `books_bills` (5, 839), `books_bin_stock` (2, 295), `books_bin_transfers` (3, 295), `books_bins` (5, 295), `books_book_members` (5, 295), `books_books` (4, 413), `books_bundle_items` (5, 295), `books_cash_basis_balances` (2, 295), `books_cash_basis_lines` (2, 295), `books_cash_basis_tax_lines` (2, 295), `books_close_overrides` (4, 407), `books_credit_memo_applications` (4, 295), `books_credit_memo_lines` (5, 356), `books_credit_memo_tax_lines` (2, 295), `books_credit_memos` (5, 919), `books_customers` (5, 295), `books_deposit_items` (4, 721), `books_deposit_lines` (5, 310), `books_deposits` (5, 846), `books_doc_sequences` (3, 331), `books_document_sends` (2, 295), `books_estimate_lines` (5, 352), `books_estimate_responses` (2, 295), `books_estimates` (5, 660), `books_expense_lines` (5, 310), `books_expenses` (5, 800), `books_inventory_adjustment_lines` (5, 295), `books_inventory_adjustments` (5, 921), `books_invoice_due_totals` (2, 295), `books_invoice_lines` (5, 348), `books_invoice_tax_lines` (2, 295), `books_invoices` (5, 967), `books_journal_entries` (5, 970), `books_journal_lines` (5, 523), `books_party_balances` (2, 295), `books_party_contacts` (5, 295), `books_payable_items` (2, 295), `books_payment_applications` (5, 310), `books_payment_day_totals` (2, 295), `books_payments` (5, 802), `books_products` (5, 295), `books_purchase_order_lines` (5, 489), `books_purchase_orders` (5, 811), `books_receivable_items` (2, 295), `books_reconcile_lines` (2, 295), `books_reconciled_lines` (2, 295), `books_reconciliation_lines` (4, 432), `books_reconciliations` (5, 1753), `books_refund_receipt_credits` (2, 295), `books_refund_receipt_lines` (5, 362), `books_refund_receipt_sale_lines` (2, 295), `books_refund_receipt_tax_lines` (2, 295), `books_refund_receipts` (5, 841), `books_sales_receipt_lines` (5, 360), `books_sales_receipt_tax_lines` (2, 295), `books_sales_receipts` (5, 841), `books_settings` (3, 331), `books_sidebar_shortcuts` (5, 322), `books_statements` (4, 295), `books_stock_layers` (2, 295), `books_stock_moves` (2, 295), `books_tax_agencies` (5, 295), `books_tax_rates` (5, 295), `books_undeposited_items` (2, 295), `books_vendor_credit_applications` (4, 295), `books_vendor_credit_lines` (5, 322), `books_vendor_credits` (5, 839), `books_vendor_refund_lines` (5, 308), `books_vendor_refunds` (5, 723), `books_vendors` (5, 295), `books_write_offs` (4, 742)
- **calendar:** `calendar_events` (5, 242), `calendar_members` (2, 260)
- **drive:** `drive_item_versions` (2, 608), `drive_items` (3, 337), `drive_shares` (1, 413)
- **mail:** `mail_mailbox_members` (2, 484)
- **text:** `text_comments` (3, 388)

### Multi-value fields

Query: `@multi_fields` in `schema-inventory.sql`.

| Owner | Field | Type | maxSelect |
|---|---|---|---|
| boards | `boards_cards.assignees` | relation | 20 |
| boards | `boards_cards.labels` | relation | 20 |
| books | `books_bank_matches.lines` | relation | 50 |
| books | `books_books.copy_kinds` | select | 3 |
| books | `books_tax_rates.components` | relation | 10 |
| drive | `drive_item_versions.editors` | relation | 999 |
| mail | `mail_domains.coverage_groups` | relation | 999 |
| mail | `mail_identities.hidden_address_views` | relation | 999 |
| mail | `mail_messages.attachment_thumbnails` | file | 20 |
| mail | `mail_messages.attachments` | file | 20 |

### File fields

Query: `@file_fields` in `schema-inventory.sql`.

| Owner | Field | Values |
|---|---|---|
| boards | `boards_attachments.file` | one |
| books | `books_attachments.file` | one |
| books | `books_attachments.thumbnail` | one |
| books | `books_bank_files.file` | one |
| books | `books_settings.logo` | one |
| core | `form_submission_files.file` | one |
| core | `org_branding.logo` | one |
| core | `users.avatar` | one |
| drive | `drive_item_versions.file` | one |
| drive | `drive_item_versions.yjs_state` | one |
| drive | `drive_items.file` | one |
| drive | `drive_items.thumbnail` | one |
| mail | `mail_messages.attachment_thumbnails` | many |
| mail | `mail_messages.attachments` | many |
| mail | `mail_messages.body_html` | one |
| mail | `mail_messages.raw_headers` | one |

Ferrobase `file` holds one file. The two `mail_messages` fields with many files need the two recipes.

### View collections

Query: `@views` in `schema-inventory.sql`.

12 view collections. Ferrobase has no view collections.

| Owner | View | SQL length (characters) |
|---|---|---|
| books | `books_access` | 6686 |
| books | `books_audit_log` | 31357 |
| books | `books_bank_match_suggestions` | 780 |
| books | `books_estimate_public` | 484 |
| books | `books_invoice_due_totals` | 235 |
| books | `books_invoice_public` | 784 |
| books | `books_party_balances` | 503 |
| books | `books_payment_day_totals` | 199 |
| books | `books_reconcile_lines` | 1062 |
| books | `books_reconciled_lines` | 733 |
| books | `books_refund_receipt_sale_lines` | 276 |
| books | `books_undeposited_items` | 1154 |

## Core collections by area

Query: `@core_areas`, `@core_gone` in `schema-inventory.sql`.

43 core collections. The area is a proposal and uses the area names of `core-import-map.md` and `core-go-triage.md`. Where Ferrobase supplies the function, the area is the one that keeps the screens or the calls, and the table of that collection can go away. The `Triage` column names the module row of `core-go-triage.md`, or the screens that use the collection when no module row applies.

| Area | Collection | v1 name | Table goes away | Triage |
|---|---|---|---|---|
| `automation` | `automation_catalog` | `core_automation_catalog` | yes | the function `core.automationCatalog` (`automation`, TS) |
| `automation` | `classifications` | `core_classifications` | no | `classifier`, TS |
| `automation` | `classifier_labels` | `core_classifier_labels` | no | `classifier`, TS |
| `automation` | `classifier_usage` | `core_classifier_usage` | no | `classifier`, TS |
| `automation` | `rule_runs` | `core_rule_runs` | no | `automation`, TS |
| `automation` | `rules` | `core_rules` | no | `automation`, TS |
| `editor` | `realtime_doc_checkpoints` | `core_realtime_doc_checkpoints` | yes | Ferrobase Yjs (`realtime`): planned (sync 2d-3), not built |
| `forms` | `form_publications` | `core_form_publications` | no | `webforms`, TS |
| `forms` | `form_submission_files` | `core_form_submission_files` | no | `webforms`, TS |
| `forms` | `form_submissions` | `core_form_submissions` | no | `webforms`, TS |
| `forms` | `forms` | `core_forms` | no | `forms`, TS |
| `lib` | `webhook_deliveries` | `core_webhook_deliveries` | no | `webhookin`, TS |
| `notify` | `comment_mentions` | `core_comment_mentions` | no | mentions are part of `notify`, TS |
| `notify` | `notifications` | `core_notifications` | no | `notify`, TS |
| `notify` | `push_subscriptions` | `core_push_subscriptions` | open | `push`, Ferrobase addition |
| `org` | `app_passwords` | `core_app_passwords` | yes | Ferrobase app passwords (`authfactor`, removed) |
| `org` | `audit_logs` | `core_audit_logs` | no | `audit`, TS |
| `org` | `autoupgrade_state` | `core_autoupgrade_state` | open | `autoupgrade`, Ferrobase addition; the choice screen stays |
| `org` | `demo_leads` | `core_demo_leads` | no | demo start (`coreserver`), TS |
| `org` | `group_members` | `core_group_members` | yes | Ferrobase `group_members` (`groups`, removed) |
| `org` | `groups` | `core_groups` | yes | Ferrobase `user_groups` (`groups`, removed) |
| `org` | `invite_tokens` | `core_invite_tokens` | yes | Ferrobase invites (`coreserver`, removed) |
| `org` | `label_assignments` | `core_label_assignments` | no | `pb_migrations`, TinyCld table, TS |
| `org` | `labels` | `core_labels` | no | `pb_migrations`, TinyCld table, TS |
| `org` | `mfa_totp` | `core_mfa_totp` | yes | Ferrobase TOTP (`mfa`, removed) |
| `org` | `oauth_clients` | `core_oauth_clients` | open | `oauth`, Ferrobase addition |
| `org` | `oauth_grants` | `core_oauth_grants` | open | `oauth`, Ferrobase addition |
| `org` | `org_branding` | `core_org_branding` | no | `branding`, TS |
| `org` | `org_pkg_access` | `core_org_pkg_access` | no | `pkgaccess`, TS |
| `org` | `passkeys` | `core_passkeys` | open | `passkey`, Ferrobase addition |
| `org` | `pkg_terms` | `core_pkg_terms` | no | `pkgterms`, TS |
| `org` | `pkg_terms_decisions` | `core_pkg_terms_decisions` | no | `pkgterms`, TS |
| `org` | `users` | `core_users` | open | Ferrobase `users` with extra fields (design section 6) |
| `reports` | `report_shares` | `core_report_shares` | no | `reports`, TS |
| `reports` | `reports` | `core_reports` | no | `reports`, TS |
| `shell` | `backups` | `core_backups` | yes | Ferrobase backups (`backup`, removed) |
| `shell` | `pkg_bad_bundle` | `core_pkg_bad_bundle` | yes | Ferrobase package operations (`pkgbuild`, `installjob`, removed) |
| `shell` | `pkg_build` | `core_pkg_build` | yes | Ferrobase package operations (`pkgbuild`, removed) |
| `shell` | `pkg_install_log` | `core_pkg_install_log` | yes | Ferrobase package operations (`installjob`, removed) |
| `shell` | `pkg_registry` | `core_pkg_registry` | yes | Ferrobase package operations (`coreserver`, removed) |
| `shell` | `settings` | `core_settings` | no | `pb_migrations`, TinyCld table, TS; settings screens |
| `shell` | `system_settings` | `core_system_settings` | yes | Ferrobase settings (`syscfg`, removed) |
| `shell` | `user_preferences` | `core_user_preferences` | no | `pb_migrations`, TinyCld table, TS; settings screens |

"Table goes away":

- `yes`: the Go module is `removed` and Ferrobase keeps the data itself, or a function of core gives the data and needs no table (`automation_catalog`). Do not assign the collection to a lane.
- `no`: the module is `ts`, or the table is a TinyCld table (`pb_migrations`, `coreserver` files that become TS).
- `open`: not clear. The module is a Ferrobase addition that is not designed here, or the table is `users`, whose extra fields and rules need work.

| Table goes away | Collections |
|---|---|
| yes | 13 |
| no | 24 |
| open | 6 |
| **Total** | 43 |

Open points:

- The design (section 6) lets a collection name carry its area (`forms_submissions`). The v1 names here keep the present names. The list of names is a decision of the builder.
- `users` is a Ferrobase table. `core_users` is not expected to be a table of `schema.ts`.
