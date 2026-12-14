  assert.equal(url, 'https://ifilo.net/v/New_123');
  return new Response(
    '<meta property="og:image" content="https://star.ifilo.net/filo/video/new/thumb.webp">' +
    '<meta property="og:description" content="Updated title: توضیح تازه">',
    { status: 200, headers: { 'content-type': 'text/html' } }
  );
});
assert.equal(fetched, 2);
assert.equal(enriched.schemaVersion, 3);
assert.equal(enriched.videos[0].thumbnailUrl, 'https://star.ifilo.net/filo/video/new/thumb.webp');
assert.equal(enriched.videos[0].description, 'توضیح تازه');
assert.equal(enriched.videos[1].thumbnailUrl, 'https://star.ifilo.net/filo/video/old/thumb.webp');
assert.equal(enriched.videos[1].description, 'Old title');

const many = Array.from({ length: 60 }, (_, i) => ({
  status: 'public_verified',
  newVideoCode: 'Vid' + String(i).padStart(5, '0'),
  repostTitle: 'Video ' + i,
  submittedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString()
}));
assert.equal(buildCatalog({ posts: many }).videos.length, MAX_VIDEOS);

console.log('FILO_HUB_CATALOG_TESTS_OK');
}

main().catch(error => {