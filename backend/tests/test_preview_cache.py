from smartpro.preview_cache import PreviewCache


def test_bounded_lru_and_expiry():
    now=[0]
    cache=PreviewCache(max_bytes=6,max_entries=2,ttl=5,clock=lambda:now[0])
    cache.put(("a",1),2,b"aa")
    cache.put(("b",1),2,b"bb")
    assert cache.get(("a",1))==(2,b"aa")
    cache.put(("c",1),2,b"cc")
    assert cache.get(("b",1)) is None
    cache.put(("d",1),2,b"1234567")
    assert cache.get(("d",1)) is None
    assert cache.bytes==4
    cache.put(("d",1),3,b"12345")
    assert cache.bytes==5 and len(cache.entries)==1
    now[0]=5
    assert cache.get(("d",1)) is None and cache.bytes==0


def test_key_contains_version_digest_and_page():
    cache=PreviewCache()
    cache.put(("version","digest",1),2,b"preview")
    assert cache.get(("other","digest",1)) is None
    assert cache.get(("version","changed",1)) is None
    assert cache.get(("version","digest",2)) is None
