function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function jsonOrError(res) {
  const text = await res.text();
  if (!res.ok) {
    const snippet = text ? text.slice(0, 2000) : '';
    throw new Error(`digitalocean_http_${res.status}:${snippet}`);
  }
  return text ? JSON.parse(text) : {};
}

export async function createDroplet({ token, name, region, size, image, userData, tags }) {
  const payload = {
    name,
    region,
    size,
    image,
    monitoring: true,
    backups: false,
    user_data: userData,
    tags: Array.isArray(tags) ? tags : undefined,
  };

  const res = await fetch('https://api.digitalocean.com/v2/droplets', {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify(payload),
  });

  return jsonOrError(res);
}

export async function getDroplet({ token, dropletId }) {
  const res = await fetch(`https://api.digitalocean.com/v2/droplets/${encodeURIComponent(dropletId)}`, {
    headers: headers(token),
  });
  return jsonOrError(res);
}

export async function createDropletAndWait({ token, name, region, size, image, userData, tags }) {
  const created = await createDroplet({ token, name, region, size, image, userData, tags });
  const droplet = created && created.droplet ? created.droplet : null;
  if (!droplet || !droplet.id) {
    throw new Error('digitalocean_missing_droplet_id');
  }

  const dropletId = String(droplet.id);

  // Poll droplet info for up to ~3 minutes.
  const start = Date.now();
  while (Date.now() - start < 3 * 60 * 1000) {
    const info = await getDroplet({ token, dropletId });
    const d = info && info.droplet ? info.droplet : null;

    let ipv4 = '';
    const v4 = d && d.networks && Array.isArray(d.networks.v4) ? d.networks.v4 : [];
    for (const n of v4) {
      if (n && n.type === 'public' && n.ip_address) {
        ipv4 = String(n.ip_address);
        break;
      }
    }

    if (ipv4) {
      return { dropletId, ipv4 };
    }

    await new Promise((r) => setTimeout(r, 5000));
  }

  return { dropletId, ipv4: '' };
}
