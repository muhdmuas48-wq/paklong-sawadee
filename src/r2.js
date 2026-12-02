function parseRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  const spec = rangeHeader.slice(6).split(',')[0].trim();
  const [startStr, endStr] = spec.split('-');

  let start = startStr === '' ? null : Number(startStr);
  let end = endStr === '' ? null : Number(endStr);

  if (start === null && end !== null) {
    // Suffix byte range: bytes=-500
    start = Math.max(0, totalSize - end);
    end = totalSize - 1;
  } else if (start !== null && end === null) {
    end = totalSize - 1;
  }

  if (
    start === null ||
    end === null ||
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    start < 0 ||
    end >= totalSize ||
    start > end
  ) {
    return 'invalid';
  }

  return { offset: start, length: end - start + 1, start, end };
}

export async function streamR2Object(bucket, key, request, fallbackMime, filename, forceDownload = false) {
  const head = await bucket.head(key);
  if (!head) {
    return new Response(JSON.stringify({ error: 'Fail tidak dijumpai dalam storan R2.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const totalSize = head.size;
  const rangeHeader = request.headers.get('Range');
  const parsedRange = parseRangeHeader(rangeHeader, totalSize);

  if (parsedRange === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${totalSize}` },
    });
  }

  const object = parsedRange
    ? await bucket.get(key, { range: { offset: parsedRange.offset, length: parsedRange.length } })
    : await bucket.get(key);

  if (!object) {
    return new Response(JSON.stringify({ error: 'Fail gagal dibaca dari R2.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.get('Content-Type')) {
    headers.set('Content-Type', fallbackMime || 'application/octet-stream');
  }
  headers.set('Accept-Ranges', 'bytes');
  headers.set('ETag', object.httpEtag);
  headers.set('Cache-Control', 'public, max-age=3600');

  if (filename) {
    const safeName = filename.replace(/["\\\r\n]/g, '_');
    const disposition = forceDownload ? 'attachment' : 'inline';
    headers.set('Content-Disposition', `${disposition}; filename="${safeName}"`);
  }

  if (parsedRange) {
    headers.set('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${totalSize}`);
    headers.set('Content-Length', String(parsedRange.length));
    return new Response(object.body, { status: 206, headers });
  }

  headers.set('Content-Length', String(totalSize));
  return new Response(object.body, { status: 200, headers });
}
