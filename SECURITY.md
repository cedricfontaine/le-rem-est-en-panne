# Security Considerations for Cloud Run Logs Usage

## Overview

This document outlines the security considerations and improvements made when using Cloud Run logs for website traffic statistics.

## Security Issues Identified and Addressed

### 1. **IP Address Privacy** ✅ Fixed

**Issue**: Raw IP addresses were being extracted and stored in memory, which could be a privacy concern (GDPR, etc.).

**Solution**: 
- IP addresses are now immediately hashed using SHA-256 before being stored or counted
- Only hashed IPs are used for unique visitor counting
- Raw IPs are never exposed in API responses or stored

**Code**: `extractAndHashIPFromLogEntry()` function in `src/app/api/admin/stats/route.ts`

### 2. **Token in URL Query Parameters** ✅ Fixed

**Issue**: Admin tokens were passed as query parameters, which can be:
- Logged in server logs
- Visible in browser history
- Exposed in referrer headers

**Solution**:
- Primary authentication now uses `Authorization: Bearer <token>` header
- Query parameter support kept as fallback for compatibility
- Rate limiting added to prevent brute force attacks

**Code**: Updated in both `src/app/api/admin/stats/route.ts` and `src/app/api/admin/reports/route.ts`

### 3. **No Rate Limiting** ✅ Fixed

**Issue**: Admin endpoints could be called unlimited times, leading to:
- Potential DoS attacks
- Unnecessary Cloud Logging API costs
- Performance degradation

**Solution**:
- In-memory rate limiting: 20 requests per minute per token
- Rate limit based on token hash (not IP, since token is required)
- Returns HTTP 429 when limit exceeded

**Code**: `isAdminRateLimited()` function in both admin endpoints

### 4. **Overly Broad IAM Permissions** ⚠️ Partially Addressed

**Issue**: `roles/logging.viewer` gives access to ALL logs in the project, not just Cloud Run logs.

**Current Solution**: 
- Using `roles/logging.viewer` with strict filtering in the query
- Logs are filtered by service name, region, and endpoint patterns

**Recommended Improvement** (Optional):
Create a custom IAM role with minimal permissions:
```bash
# Create custom role (only logging.logEntries.list is needed)
gcloud iam roles create cloudRunLogsViewer \
  --project=rem-status-prod \
  --title="Cloud Run Logs Viewer" \
  --description="Can only read Cloud Run logs" \
  --permissions=logging.logEntries.list

# Assign to service account
gcloud projects add-iam-policy-binding rem-status-prod \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="projects/rem-status-prod/roles/cloudRunLogsViewer"
```

> **Note**: `logging.logEntries.list` is the only permission needed to read log entries. The `logging.logEntries.get` permission does not exist in the Google Cloud IAM system.

### 5. **Sensitive Endpoints in Logs** ✅ Fixed

**Issue**: Admin endpoints and API routes were included in traffic statistics, potentially exposing:
- Admin access patterns
- API usage patterns

**Solution**:
- Added filters to exclude `/api/*` and `/admin/*` endpoints from statistics
- Only public page views are counted

**Code**: Filter includes `AND NOT httpRequest.requestUrl=~"/api/.*" AND NOT httpRequest.requestUrl=~"/admin/.*"`

### 6. **Cost and Performance** ✅ Improved

**Issue**: 
- Reading up to 10,000 log entries per query could be expensive and slow
- No caching meant repeated queries for the same data

**Solution**:
- Reduced `pageSize` from 10,000 to 5,000 entries
- Rate limiting prevents excessive API calls
- Future improvement: Add caching layer (e.g., Redis or in-memory cache with TTL)

### 7. **Error Information Disclosure** ✅ Fixed

**Issue**: Error messages could expose internal details.

**Solution**:
- Generic error messages returned to client
- Detailed errors only logged server-side
- No sensitive information in error responses

### 8. **Contact Form Data** ✅ Secured

**Issue**: Contact form submissions (name, email, message) must not be readable by anyone except authorized operators.

**Solution**:
- **Firestore rules**: Client access is fully disabled (`allow read, write: if false`). All reads/writes go through the Firebase Admin SDK on the server only.
- **No public API for content**: There is no API that returns contact message content or lists messages. The admin endpoint `/api/admin/contacts` returns only the **count** of messages (for the admin dashboard), never the documents or their fields.
- **Write-only from public**: The contact form calls `POST /api/contact`, which writes to Firestore; there is no GET or list endpoint for contact messages exposed to the front end or unauthenticated users.

**Result**: Contact form data can only be consulted via the Firebase/Firestore console (or a future, strictly protected admin tool), not via the website or its APIs.

### 9. **Origin/Referer check for public forms** ✅ Implemented

**Issue**: `POST /api/report` and `POST /api/contact` could be called from any origin (other sites, scripts), increasing abuse and cost risk.

**Solution**:
- **`src/lib/allowed-origin.ts`**: Helper `isAllowedOriginOrReferer(request)` checks that the request’s `Origin` header equals the allowed base URL, or that the `Referer` header starts with that base URL.
- **Allowed base URL**: From `NEXT_PUBLIC_BASE_URL` (e.g. `https://www.le-rem-est-en-panne.ca`). If not set, the check is skipped (e.g. local dev without env).
- **Applied to**: `POST /api/report` and `POST /api/contact`. Requests that fail the check receive `403 Forbidden`.
- **Note**: Origin/Referer can be spoofed by non-browser clients; this mainly blocks cross-site usage from browsers. Rate limiting and “one report per IP per hour” remain the main protections.

### 10. Facebook Ingest Webhook and Gemini API ✅ Documented

**Facebook ingest (Apify webhook)**:
- The endpoint `POST /api/ingest/facebook` is protected by a shared secret token.
- **Environment variables**: `FACEBOOK_INGEST_TOKEN` or `APIFY_WEBHOOK_TOKEN` (Apify sends this in the request; only requests with a matching token are accepted).
- If you use Apify’s **default webhook payload** (run metadata with `resource.defaultDatasetId` but no items in body), the API fetches the dataset from Apify. Then **`APIFY_API_TOKEN`** or **`APIFY_TOKEN`** must be set (server-side only) so the backend can call `GET https://api.apify.com/v2/datasets/{id}/items`.
- The token must be kept secret and never exposed to the client or in logs. Configure it in Apify Schedule’s webhook settings (header or query).
- No post URL or author name is stored or exposed; only parsed type and optional station are persisted.

**Gemini API**:
- Parsing of Facebook post text (type and station) uses Google’s Gemini API.
- **Environment variable**: `GEMINI_API_KEY`. Use a server-side-only key; never expose it to the client or in frontend code.
- The key is used only in the ingest route (`src/app/api/ingest/facebook/route.ts`). Prefer a restricted API key (e.g. by IP or referrer) if your provider supports it.

### 11. **Status API (GET /api/status)** ✅ Protected

**Issue**: The status endpoint is public; third-party apps (e.g. iOS) could poll it without limit, increasing Firestore/CPU cost.

**Solution**:
- **Rate limiting**: 120 requests/minute per IP for anonymous callers (e.g. web). 200 requests/minute per API key when a valid key is sent.
- **Optional API key**: Set `STATUS_API_KEY` in env. Clients (e.g. iOS app) send it via `Authorization: Bearer <key>` or header `X-Status-API-Key: <key>`. Requests with a valid key are rate-limited by key instead of IP (higher quota for the app). If the key is not set, only IP rate limiting applies.
- **Usage for iOS**: Generate a random secret, set it as `STATUS_API_KEY` on the server, and give it to the app developer. The app should send it on every request. If the key is leaked, rotate `STATUS_API_KEY` and update the app. Recommend polling at most every 15–30 seconds to stay within limits.

## Current Security Measures

1. ✅ **IP Hashing**: All IPs are hashed immediately upon extraction
2. ✅ **Authorization Header**: Tokens use Bearer authentication
3. ✅ **Rate Limiting**: 20 requests/minute per token
4. ✅ **Endpoint Filtering**: Admin/API endpoints excluded from stats
5. ✅ **Query Filtering**: Strict filters limit log access scope
6. ✅ **Error Handling**: No sensitive information in error responses
7. ✅ **Contact Data**: Form data stored in Firestore; no API exposes message content (admin sees count only)
8. ✅ **Origin/Referer**: `POST /api/report` and `POST /api/contact` require Origin or Referer to match `NEXT_PUBLIC_BASE_URL`
9. ✅ **Facebook Ingest**: Webhook protected by token (`FACEBOOK_INGEST_TOKEN` / `APIFY_WEBHOOK_TOKEN`); no post URL or author stored
10. ✅ **Gemini API**: `GEMINI_API_KEY` used only server-side in ingest route; never exposed to client
11. ✅ **Status API**: Rate limit by IP (120/min) and optional `STATUS_API_KEY` for apps (200/min per key)

## Recommendations for Production

1. **Use Custom IAM Role**: Create a minimal role instead of `roles/logging.viewer`
2. **Add Caching**: Implement Redis or in-memory cache with 1-5 minute TTL
3. **Monitor Costs**: Set up billing alerts for Cloud Logging API usage
4. **Rotate Admin Token**: Change `ADMIN_TOKEN` regularly
5. **Use Secret Manager**: Store `ADMIN_TOKEN` in Secret Manager instead of environment variable
6. **Add Audit Logging**: Log all admin API access attempts
7. **Consider VPC**: For additional security, deploy in a VPC with private endpoints

## Cost Considerations

- Cloud Logging API: First 50 GB/month free, then $0.50/GB
- Each query reads up to 5,000 entries
- With rate limiting (20 req/min), max ~1,200 queries/hour = ~6M entries/hour
- Estimated cost: ~$0.01-0.10/month for typical usage

## Compliance Notes

- **GDPR**: IP addresses are hashed, not stored, and only used for counting
- **Privacy**: No personal data is collected or stored
- **Data Retention**: Logs follow GCP default retention (30 days)
