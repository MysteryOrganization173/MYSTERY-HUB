import time, hmac, hashlib, json

def verify(raw: bytes, timestamp: str, signature: str, secret: str):
    if not secret or not timestamp.isdecimal() or abs(time.time()-int(timestamp)) > 300:
        raise ValueError('Expired timestamp or missing secret')
    mac = hmac.new(secret.encode(), timestamp.encode()+b'.'+raw, hashlib.sha256)
    if not hmac.compare_digest(mac.hexdigest(), signature):
        raise ValueError('Signature mismatch')
    return json.loads(raw)  # Persist event ID once per environment before processing.
