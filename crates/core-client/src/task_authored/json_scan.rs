use super::AuthoredFieldError;

const BAD: AuthoredFieldError = AuthoredFieldError::MalformedWrapper;

/// Losslessly scans a top-level JSON object into `(unescaped_key, raw_value)`
/// pairs so duplicate and unicode-escaped duplicate keys are rejected before
/// map deserialization can collapse them.
pub(crate) fn scan_json_object(src: &str) -> Result<Vec<(String, &str)>, AuthoredFieldError> {
    let bytes = src.as_bytes();
    let mut pos = skip_ws(bytes, 0);
    if bytes.get(pos) != Some(&b'{') {
        return Err(BAD);
    }
    pos = skip_ws(bytes, pos + 1);
    if bytes.get(pos) == Some(&b'}') {
        return ensure_eof(bytes, pos + 1).map(|()| Vec::new());
    }
    let mut entries = Vec::new();
    loop {
        let (entry, next) = read_member(src, pos)?;
        entries.push(entry);
        if bytes.get(next) == Some(&b'}') {
            return ensure_eof(bytes, next + 1).map(|()| entries);
        }
        pos = skip_ws(bytes, next.saturating_add(1));
        if bytes.get(next) != Some(&b',') || bytes.get(pos) != Some(&b'"') {
            return Err(BAD);
        }
    }
}

fn ensure_eof(bytes: &[u8], pos: usize) -> Result<(), AuthoredFieldError> {
    (skip_ws(bytes, pos) == bytes.len())
        .then_some(())
        .ok_or(BAD)
}

fn read_member(src: &str, start: usize) -> Result<((String, &str), usize), AuthoredFieldError> {
    let bytes = src.as_bytes();
    let key_end = skip_json_string(bytes, start)?;
    let key: String = serde_json::from_str(&src[start..key_end]).map_err(|_| BAD)?;
    let colon = skip_ws(bytes, key_end);
    if bytes.get(colon) != Some(&b':') {
        return Err(BAD);
    }
    let val_start = skip_ws(bytes, colon + 1);
    let val_end = match bytes.get(val_start) {
        Some(&b'"') => skip_json_string(bytes, val_start)?,
        Some(&(b'{' | b'[')) => skip_json_compound(bytes, val_start)?,
        Some(_) => skip_primitive(bytes, val_start),
        None => return Err(BAD),
    };
    Ok(((key, &src[val_start..val_end]), skip_ws(bytes, val_end)))
}

fn skip_ws(bytes: &[u8], mut pos: usize) -> usize {
    while matches!(bytes.get(pos), Some(b' ' | b'\t' | b'\n' | b'\r')) {
        pos += 1;
    }
    pos
}

fn skip_primitive(bytes: &[u8], mut pos: usize) -> usize {
    while matches!(bytes.get(pos), Some(b) if !matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b',' | b'}' | b']'))
    {
        pos += 1;
    }
    pos
}

fn skip_json_string(bytes: &[u8], start: usize) -> Result<usize, AuthoredFieldError> {
    if bytes.get(start) != Some(&b'"') {
        return Err(BAD);
    }
    let mut idx = start + 1;
    while let Some(&byte) = bytes.get(idx) {
        if byte == b'"' {
            return Ok(idx + 1);
        }
        idx += if byte == b'\\' { 2 } else { 1 };
        if idx > bytes.len() {
            return Err(BAD);
        }
    }
    Err(BAD)
}

fn skip_json_compound(bytes: &[u8], start: usize) -> Result<usize, AuthoredFieldError> {
    let mut depth = 1usize;
    let mut idx = start + 1;
    while idx < bytes.len() && depth > 0 {
        match bytes[idx] {
            b'"' => idx = skip_json_string(bytes, idx)?,
            b'{' | b'[' => {
                depth += 1;
                idx += 1;
            }
            b'}' | b']' => {
                depth -= 1;
                idx += 1;
            }
            _ => idx += 1,
        }
    }
    (depth == 0).then_some(idx).ok_or(BAD)
}
