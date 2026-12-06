# Security Specification — กองกลองห้อง2

## 1. Data Invariants
1. **Default Deny**: Any unmatched Firestore path MUST be rejected (`allow read, write: if false`).
2. **Strict Path IDs**: All single-document operations (`get`, `create`, `update`, `delete`) validate `isValidId(docId)` matching `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
3. **Strict Schema Enforcement (`isValid*`)**: Every `create` and `update` MUST pass a standalone validation helper enforcing exact keys (`keys().hasAll(...) && keys().hasOnly(...)`), strict value types, enum sets, numeric bounds, date patterns (`YYYY-MM-DD`), and `.size()` caps on every string.
4. **No Shadow Fields**: Unknown properties (e.g. `isAdmin`, `bypass`, `ghostField`) MUST be rejected on every collection.
5. **PIN Privacy & Hashing**: Treasurer PIN is stored only as a SHA-256 hash (`treasurerPinHash`), never plaintext.
6. **Permanent Expense Receipts**: Expense receipt images are preserved as evidence (`receiptDataUrl`) and never auto-deleted on read/approval.
7. **Slip Cleanup after Drive Upload**: When a slip is uploaded to Google Drive, `slipDataUrl` is cleared (`""`) while preserving `driveFileId`, `driveFileUrl`, and `driveFileName`.
8. **In-Memory OAuth Token**: Google Drive OAuth Access Token is stored strictly in JavaScript memory and cleared on sign-out, never persisted to `localStorage` or `sessionStorage`.

## 2. The Dirty Dozen Adversarial Payloads
1. **Shadow Field Injection on Student**: Creating a student with an extra `role: "admin"` field -> MUST FAIL (`hasOnly`).
2. **Oversized String Poisoning on Student**: `firstName` with 500 characters (> 80) -> MUST FAIL.
3. **Invalid Student Number**: `number: 0` or `number: -5` or `number: "1"` -> MUST FAIL.
4. **Invalid Duty Day Enum**: `dutyDay: "sunday"` -> MUST FAIL.
5. **Negative Fund Round Amount**: `amountPerStudent: -100` -> MUST FAIL.
6. **Invalid Due Date Format**: `dueDate: "tomorrow"` (fails `^[0-9]{4}-[0-9]{2}-[0-9]{2}$`) -> MUST FAIL.
7. **Payment Ghost Field / Oversized Slip**: `slipDataUrl` > 350,000 chars or extra `verifiedByAdmin: true` -> MUST FAIL.
8. **Invalid Payment Status Enum**: `status: "free"` -> MUST FAIL.
9. **Duty Record Negative Fine**: `fineAmount: -50` -> MUST FAIL.
10. **Expense Zero/Negative Amount**: `amount: 0` -> MUST FAIL.
11. **Malformed Document ID Poisoning**: Creating `/students/../../evil` or 200-char ID -> MUST FAIL (`isValidId`).
12. **Unmatched Collection Access**: Reading or writing `/secret_collection/doc1` -> MUST FAIL (default deny).
