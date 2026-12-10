import https from 'https';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
    exchangeNpssoForAccessCode,
    exchangeAccessCodeForAuthTokens,
    getUserPlayedGames
} from 'psn-api';
import config from '../src/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STEAM_API_KEY = process.env.STEAM_API_KEY;
const PSN_NPSSO = process.env.PSN_NPSSO;

const fetchJSON = (url) => {
    return new Promise((resolve, reject) => {
        https.get(url, (res) => {
            let data = '';
            res.on('data', (chunk) => {
                data += chunk;
            });
            res.on('end', () => {
                if (res.statusCode === 200) {
                    try {
                        resolve(JSON.parse(data));
                    } catch (e) {
                        reject(new Error('Failed to parse response: ' + e.message));
                    }
                } else {
                    reject(new Error(`API returned ${res.statusCode}`));
                }
            });
        }).on('error', (err) => {
            reject(err);
        });
    });
};

const fetchSteam = async () => {
    if (!STEAM_API_KEY) {
        console.warn('⚠️ STEAM_API_KEY not found, skipping Steam');
        return null;
    }

    console.log(`Fetching Steam data for ${config.steamUser}...`);
    try {
        // 1. Resolve Vanity URL to SteamID64
        const vanityUrl = `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v0001/?key=${STEAM_API_KEY}&vanityurl=${encodeURIComponent(config.steamUser)}`;
        const vanityData = await fetchJSON(vanityUrl);

        if (vanityData.response?.success !== 1) {
            console.error('❌ Failed to resolve Steam vanity URL');
            return null;
        }

        const steamId = vanityData.response.steamid;
        console.log(`✅ Steam: Resolved SteamID ${steamId}`);

        // 2. Check Player Summaries (actively playing right now)
        const summaryUrl = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${STEAM_API_KEY}&steamids=${steamId}`;
        const summaryData = await fetchJSON(summaryUrl);
        const player = summaryData.response?.players?.[0];

        if (player && player.gameextrainfo) {
            const result = {
                title: player.gameextrainfo,
                platform: 'steam',
                game_id: Number(player.gameid) || player.gameid,
                url: `https://store.steampowered.com/app/${player.gameid}`,
                playing: true,
                last_played: Math.floor(Date.now() / 1000)
            };
            console.log(`✅ Steam: Currently playing "${result.title}"`);
            return result;
        }

        // 3. Get Owned Games (includes rtime_last_played beyond Steam's 2-week window)
        const ownedUrl = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${STEAM_API_KEY}&steamid=${steamId}&include_appinfo=1&include_played_free_games=1&format=json`;
        const ownedData = await fetchJSON(ownedUrl);
        const ownedGames = ownedData.response?.games || [];

        const mostRecentOwned = ownedGames
            .filter((g) => g.rtime_last_played && g.rtime_last_played > 0)
            .sort((a, b) => b.rtime_last_played - a.rtime_last_played)[0];

        if (mostRecentOwned) {
            const result = {
                title: mostRecentOwned.name,
                platform: 'steam',
                game_id: mostRecentOwned.appid,
                url: `https://store.steampowered.com/app/${mostRecentOwned.appid}`,
                playing: false,
                playtime_2weeks: mostRecentOwned.playtime_2weeks || 0,
                playtime_forever: mostRecentOwned.playtime_forever || 0,
                last_played: mostRecentOwned.rtime_last_played
            };
            console.log(`✅ Steam: Most recently played "${result.title}" (${new Date(result.last_played * 1000).toISOString()})`);
            return result;
        }

        // 4. Fallback to GetRecentlyPlayedGames if rtime_last_played wasn't present
        const recentUrl = `https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v0001/?key=${STEAM_API_KEY}&steamid=${steamId}&format=json`;
        const recentData = await fetchJSON(recentUrl);
        const recentGame = recentData.response?.games?.[0];

        if (recentGame) {
            const result = {
                title: recentGame.name,
                platform: 'steam',
                game_id: recentGame.appid,
                url: `https://store.steampowered.com/app/${recentGame.appid}`,
                playing: false,
                playtime_2weeks: recentGame.playtime_2weeks || 0,
                playtime_forever: recentGame.playtime_forever || 0,
                last_played: Math.floor(Date.now() / 1000)
            };
            console.log(`✅ Steam: Recently played "${result.title}"`);
            return result;
        }

        console.log('ℹ️ Steam: No played games found.');
        return null;
    } catch (error) {
        console.error('❌ Error fetching Steam data:', error.message);
        return null;
    }
};

const fetchPlayStation = async () => {
    if (!PSN_NPSSO) {
        console.warn('⚠️ PSN_NPSSO not found, skipping PlayStation');
        return null;
    }

    console.log(`Fetching PlayStation data for ${config.psnUser}...`);
    try {
        const accessCode = await exchangeNpssoForAccessCode(PSN_NPSSO);
        const authorization = await exchangeAccessCodeForAuthTokens(accessCode);

        const response = await getUserPlayedGames(authorization, 'me', {
            limit: 10,
            categories: 'ps4_game,ps5_native_game'
        });

        const titles = response?.titles || [];
        if (titles.length === 0) {
            console.log('ℹ️ PlayStation: No played games found.');
            return null;
        }

        // Sort by lastPlayedDateTime descending to guarantee most recent title
        const sorted = [...titles].sort((a, b) => {
            const timeA = a.lastPlayedDateTime ? Date.parse(a.lastPlayedDateTime) : 0;
            const timeB = b.lastPlayedDateTime ? Date.parse(b.lastPlayedDateTime) : 0;
            return timeB - timeA;
        });

        const latest = sorted[0];
        const title = latest.localizedName || latest.name;
        const lastPlayedMs = latest.lastPlayedDateTime ? Date.parse(latest.lastPlayedDateTime) : 0;
        const lastPlayed = lastPlayedMs ? Math.floor(lastPlayedMs / 1000) : 0;

        const url = latest.concept?.id
            ? `https://store.playstation.com/en-us/concept/${latest.concept.id}`
            : `https://store.playstation.com/en-us/search/${encodeURIComponent(title)}`;

        const result = {
            title,
            platform: 'playstation',
            title_id: latest.titleId,
            url,
            image: latest.localizedImageUrl || latest.imageUrl || null,
            playing: false,
            last_played: lastPlayed
        };

        console.log(`✅ PlayStation: Most recently played "${result.title}" (${latest.lastPlayedDateTime || 'unknown date'})`);
        return result;
    } catch (error) {
        console.error(
            '❌ Error fetching PlayStation data (NPSSO token may be expired — refresh from https://ca.account.sony.com/api/v1/ssocookie):',
            error.message
        );
        return null;
    }
};

const pickLatestGame = (games) => {
    const valid = games.filter(Boolean);
    if (valid.length === 0) return null;

    // Prefer a game currently being played right now
    const active = valid.find((g) => g.playing);
    if (active) return active;

    // Otherwise compare last_played timestamps
    return valid.sort((a, b) => (b.last_played || 0) - (a.last_played || 0))[0];
};

const run = async () => {
    const [steamGame, psnGame] = await Promise.all([
        fetchSteam(),
        fetchPlayStation()
    ]);

    const result = pickLatestGame([steamGame, psnGame]);
    const dataPath = path.join(__dirname, '../src/data/playing.json');

    if (!result) {
        if (fs.existsSync(dataPath)) {
            console.warn('⚠️ No game data fetched from any platform; keeping existing playing.json');
            return;
        }
        fs.writeFileSync(dataPath, JSON.stringify({ title: null }, null, 2) + '\n');
        console.log(`ℹ️ Saved empty state to ${dataPath}`);
        return;
    }

    fs.writeFileSync(dataPath, JSON.stringify(result, null, 2) + '\n');
    console.log(`✅ Saved "${result.title}" (${result.platform}) to ${dataPath}`);
};

run();
