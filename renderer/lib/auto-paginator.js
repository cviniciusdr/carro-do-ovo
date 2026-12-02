(function (root) {
  'use strict';

  const CANDIDATE_ARRAY_KEYS = ['data', 'items', 'results', 'content', 'records', 'rows', 'nodes', 'edges'];
  const DEFAULT_MAX_PAGES = 10;
  const ABSOLUTE_MAX_PAGES = 100;
  const MAX_TOTAL_BYTES = 25 * 1024 * 1024;

  function getHeaderCaseInsensitive(headers, targetName) {
    if (!headers || typeof headers !== 'object') return '';
    const lower = String(targetName).toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (String(k).toLowerCase() === lower) {
        return Array.isArray(v) ? v.join(', ') : String(v ?? '');
      }
    }
    return '';
  }

  function parseLinkHeaderNext(linkHeader) {
    if (!linkHeader || typeof linkHeader !== 'string') return null;
    const parts = linkHeader.split(',');
    for (const part of parts) {
      const m = part.match(/<([^>]+)>\s*;([^]*)/);
      if (!m) continue;
      if (/rel\s*=\s*["']?next["']?/i.test(m[2])) {
        return m[1].trim();
      }
    }
    return null;
  }

  function resolveRelativeUrl(baseUrl, candidate) {
    const raw = String(candidate || '').trim();
    if (!raw) return null;
    try {
      return new URL(raw, baseUrl).toString();
    } catch {
      return null;
    }
  }

  function detectItemsPath(parsedBody) {
    if (Array.isArray(parsedBody)) return '$';
    if (!parsedBody || typeof parsedBody !== 'object') return null;
    for (const key of CANDIDATE_ARRAY_KEYS) {
      if (Array.isArray(parsedBody[key])) return key;
    }
    for (const [k, v] of Object.entries(parsedBody)) {
      if (Array.isArray(v)) return k;
    }
    return null;
  }

  function extractItemsByPath(parsedBody, itemsPath) {
    if (itemsPath === '$' || !itemsPath) {
      return Array.isArray(parsedBody) ? parsedBody : [];
    }
    const parts = String(itemsPath).split('.');
    let curr = parsedBody;
    for (const p of parts) {
      if (!curr || typeof curr !== 'object') return [];
      curr = curr[p];
    }
    return Array.isArray(curr) ? curr : [];
  }

  function detectPagination(requestUrl, parsedBody, responseHeaders) {
    if (!parsedBody || typeof parsedBody !== 'object') return null;
    const itemsPath = detectItemsPath(parsedBody);
    if (!itemsPath) return null;

    // 1. Link Header RFC 8288
    const linkHdr = getHeaderCaseInsensitive(responseHeaders, 'link');
    const linkNext = parseLinkHeaderNext(linkHdr);
    if (linkNext) {
      const resolved = resolveRelativeUrl(requestUrl, linkNext);
      if (resolved) {
        return { kind: 'next-url', nextUrl: resolved, itemsPath };
      }
    }

    // 2. Explicit next URL field in JSON
    const nextUrlCandidates = [
      parsedBody.next,
      parsedBody.nextUrl,
      parsedBody.next_page_url,
      parsedBody.links?.next
    ];
    for (const cand of nextUrlCandidates) {
      if (typeof cand === 'string' && cand.trim()) {
        const resolved = resolveRelativeUrl(requestUrl, cand);
        if (resolved) {
          return { kind: 'next-url', nextUrl: resolved, itemsPath };
        }
      }
    }

    // 3. Cursor strategy
    const cursorChecks = [
      { value: parsedBody.nextCursor, param: 'cursor' },
      { value: parsedBody.next_cursor, param: 'cursor' },
      { value: parsedBody.nextPageToken, param: 'pageToken' },
      {
        value: parsedBody.pageInfo?.hasNextPage === true ? parsedBody.pageInfo?.endCursor : null,
        param: 'after'
      }
    ];
    for (const c of cursorChecks) {
      if (typeof c.value === 'string' && c.value.trim()) {
        try {
          const u = new URL(requestUrl);
          u.searchParams.set(c.param, c.value.trim());
          return {
            kind: 'cursor',
            cursorParam: c.param,
            cursorValue: c.value.trim(),
            nextUrl: u.toString(),
            itemsPath
          };
        } catch {
          return null;
        }
      }
    }

    // 4. Numeric page / offset
    try {
      const u = new URL(requestUrl);
      const urlPage = u.searchParams.get('page');
      const currentPage = urlPage !== null ? Number(urlPage) : Number(parsedBody.page ?? parsedBody.currentPage);
      if (Number.isInteger(currentPage) && currentPage >= 1) {
        const totalPages = Number(parsedBody.totalPages ?? parsedBody.total_pages);
        const items = extractItemsByPath(parsedBody, itemsPath);
        const limit = Number(u.searchParams.get('limit') ?? u.searchParams.get('per_page') ?? parsedBody.limit ?? parsedBody.perPage ?? 0);
        const hasMoreByTotal = Number.isFinite(totalPages) && totalPages > currentPage;
        const hasMoreByFullPage = items.length > 0 && (!Number.isFinite(limit) || limit <= 0 || items.length >= limit);
        if (hasMoreByTotal || (Number.isNaN(totalPages) && hasMoreByFullPage && (urlPage !== null || parsedBody.page !== undefined))) {
          u.searchParams.set('page', String(currentPage + 1));
          return {
            kind: 'page',
            nextPage: currentPage + 1,
            nextUrl: u.toString(),
            itemsPath
          };
        }
      }
    } catch {
      // ignore invalid URL
    }

    return null;
  }

  function mergePages(pagesJsonArray, itemsPath) {
    const pages = Array.isArray(pagesJsonArray) ? pagesJsonArray : [];
    const mergedArray = [];
    for (const pageBody of pages) {
      const items = extractItemsByPath(pageBody, itemsPath || detectItemsPath(pageBody));
      for (const item of items) mergedArray.push(item);
    }
    return {
      mergedArray,
      totalItems: mergedArray.length,
      pagesFetched: pages.length
    };
  }

  function clampMaxPages(maxPages) {
    const n = Number(maxPages);
    if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_PAGES;
    return Math.min(ABSOLUTE_MAX_PAGES, Math.floor(n));
  }

  const api = {
    detectPagination,
    mergePages,
    extractItemsByPath,
    detectItemsPath,
    clampMaxPages,
    DEFAULT_MAX_PAGES,
    ABSOLUTE_MAX_PAGES,
    MAX_TOTAL_BYTES
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.autoPaginator = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
