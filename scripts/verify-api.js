import https from 'https';
import {
    exchangeNpssoForAccessCode,
    exchangeAccessCodeForAuthTokens,
    getUserPlayedGames
} from 'psn-api';
import config from '../src/config.js';

const fetchJSON = (url) => {
    return new Promise((resolve, reject) => {
        https.get(url, {
            headers: {
                'User-Agent': 'idrumgood.github.io/1.0'
            }
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => {
                data += chunk;
            });
            res.on('end', () => {
                if (res.statusCode === 204) {
                    return resolve({ statusCode: 204, body: null });
                }
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    try {
                        resolve({ statusCode: res.statusCode, body: JSON.parse(data) });
                    } catch (e) {
                        reject(e);
                    }
                } else {
                    reject(new Error(`Status ${res.statusCode}: ${data.slice(0, 200)}`));
                }
            });
        }).on('error', (err) => {
            reject(err);
        });
    });
};

const fetchText = (url) => {
    return new Promise((resolve, reject) => {
        https.get(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
            }
        }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                const redirectUrl = new URL(res.headers.location, url).toString();
                return resolve(fetchText(redirectUrl));
            }
            let data = '';
            res.on('data', (chunk) => {
                data += chunk;
            });
            res.on('end', () => {
                if (res.statusCode === 200) {
                    resolve(data);
                } else {
                    reject(new Error(`Status ${res.statusCode}`));
                }
            });
        }).on('error', (err) => {
            reject(err);
        });
    });
};

const verifyGoodreads = async () => {
    console.log('Verifying Goodreads...');
    try {
        const url = `https://www.goodreads.com/user/show/${config.goodreadsId}`;
        const html = await fetchText(url);
        const sectionMatch = html.match(/id="currentlyReadingReviews"([\s\S]*?)<\/div>\s*<\/div>\s*<div class="bigBoxBottom">/i);
        if (sectionMatch) {
            const titleMatch = sectionMatch[1].match(/<div class="firstcol">\s*<a[^>]*title="([^"]+)"/i);
            console.log('✅ Goodreads OK');
            if (titleMatch) {
                console.log('   Book:', titleMatch[1]);
            }
        } else {
            console.log('✅ Goodreads OK (no currently-reading books found)');
        }
    } catch (error) {
        console.error('❌ Goodreads Error:', error.message);
    }
};

const verifyListenBrainz = async () => {
    console.log('Verifying ListenBrainz...');
    try {
        const statsUrl = `https://api.listenbrainz.org/1/stats/user/${encodeURIComponent(config.listenbrainzUser)}/releases?range=week&count=1`;
        const statsRes = await fetchJSON(statsUrl);
        const topRelease = statsRes.body?.payload?.releases?.[0];
        if (topRelease) {
            console.log('✅ ListenBrainz OK (weekly stats)');
            console.log(`   Album: "${topRelease.release_name}" by ${topRelease.artist_name}`);
            return;
        }

        const listensUrl = `https://api.listenbrainz.org/1/user/${encodeURIComponent(config.listenbrainzUser)}/listens?count=5`;
        const listensRes = await fetchJSON(listensUrl);
        const listens = listensRes.body?.payload?.listens || [];
        console.log('✅ ListenBrainz OK (recent listens fallback; weekly stats not ready yet)');
        if (listens.length > 0) {
            const meta = listens[0].track_metadata;
            console.log(`   Latest: "${meta.release_name || meta.track_name}" by ${meta.artist_name}`);
        } else {
            console.log('   No listens found yet.');
        }
    } catch (error) {
        console.error('❌ ListenBrainz Error:', error.message);
    }
};

const verifySteam = async () => {
    console.log('Verifying Steam...');
    const steamKey = process.env.STEAM_API_KEY;
    if (!steamKey) {
        console.warn('⚠️ Steam Skipped: STEAM_API_KEY not found in environment');
        return;
    }
    try {
        const vanityUrl = `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v0001/?key=${steamKey}&vanityurl=${encodeURIComponent(config.steamUser)}`;
        const { body } = await fetchJSON(vanityUrl);
        if (body.response && body.response.success === 1) {
            console.log('✅ Steam OK (Resolved SteamID:', body.response.steamid + ')');
        } else {
            console.error('❌ Steam Failed to resolve vanity URL:', body);
        }
    } catch (error) {
        console.error('❌ Steam Error:', error.message);
    }
};

const verifyPlayStation = async () => {
    console.log('Verifying PlayStation...');
    const npsso = process.env.PSN_NPSSO;
    if (!npsso) {
        console.warn('⚠️ PlayStation Skipped: PSN_NPSSO not found in environment');
        return;
    }
    try {
        const accessCode = await exchangeNpssoForAccessCode(npsso);
        const authorization = await exchangeAccessCodeForAuthTokens(accessCode);
        const response = await getUserPlayedGames(authorization, 'me', {
            limit: 1,
            categories: 'ps4_game,ps5_native_game'
        });
        const latest = response?.titles?.[0];
        console.log('✅ PlayStation OK');
        if (latest) {
            console.log(`   Game: "${latest.localizedName || latest.name}" (${latest.lastPlayedDateTime})`);
        } else {
            console.log('   No played games found.');
        }
    } catch (error) {
        console.error('❌ PlayStation Error:', error.message);
    }
};

(async () => {
    await verifyGoodreads();
    await verifyListenBrainz();
    await verifySteam();
    await verifyPlayStation();
})();
