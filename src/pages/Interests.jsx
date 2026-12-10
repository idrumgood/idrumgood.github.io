import { useState, useEffect } from 'react';
import config from '../config';
import playingData from '../data/playing.json';
import readingData from '../data/reading.json';

const buildListenBrainzLink = (user, { releaseGroupMbid, releaseMbid } = {}) => {
    if (releaseGroupMbid) {
        return `https://listenbrainz.org/album/${releaseGroupMbid}/`;
    }
    if (releaseMbid) {
        return `https://listenbrainz.org/release/${releaseMbid}/`;
    }
    return `https://listenbrainz.org/user/${encodeURIComponent(user)}/`;
};

const fetchTopReleaseFromStats = async (user, range, signal) => {
    const response = await fetch(
        `https://api.listenbrainz.org/1/stats/user/${encodeURIComponent(user)}/releases?range=${range}&count=1`,
        { signal }
    );
    if (response.status !== 200) {
        return null;
    }
    const data = await response.json();
    const release = data?.payload?.releases?.[0];
    if (!release?.release_name) {
        return null;
    }
    return {
        title: release.release_name,
        artist: release.artist_name,
        link: buildListenBrainzLink(user, {
            releaseGroupMbid: release.release_group_mbid,
            releaseMbid: release.release_mbid
        })
    };
};

const fetchTopFromRecentListens = async (user, signal) => {
    const response = await fetch(
        `https://api.listenbrainz.org/1/user/${encodeURIComponent(user)}/listens?count=50`,
        { signal }
    );
    if (response.status !== 200) {
        return null;
    }
    const data = await response.json();
    const listens = data?.payload?.listens || [];
    if (listens.length === 0) {
        return null;
    }

    // Tally albums across recent listens to find the album most on repeat
    const albumCounts = new Map();
    for (const listen of listens) {
        const meta = listen.track_metadata;
        if (!meta?.release_name || !meta?.artist_name) continue;

        const key = `${meta.release_name.toLowerCase()}::${meta.artist_name.toLowerCase()}`;
        const existing = albumCounts.get(key);
        const mapping = meta.mbid_mapping || {};
        const additional = meta.additional_info || {};

        if (existing) {
            existing.count += 1;
            existing.latestTs = Math.max(existing.latestTs, listen.listened_at || 0);
            existing.releaseGroupMbid ||= mapping.release_group_mbid;
            existing.releaseMbid ||= mapping.release_mbid || additional.lastfm_release_mbid;
        } else {
            albumCounts.set(key, {
                count: 1,
                title: meta.release_name,
                artist: meta.artist_name,
                releaseGroupMbid: mapping.release_group_mbid || null,
                releaseMbid: mapping.release_mbid || additional.lastfm_release_mbid || null,
                latestTs: listen.listened_at || 0
            });
        }
    }

    if (albumCounts.size > 0) {
        const topAlbum = [...albumCounts.values()].sort(
            (a, b) => b.count - a.count || b.latestTs - a.latestTs
        )[0];
        return {
            title: topAlbum.title,
            artist: topAlbum.artist,
            link: buildListenBrainzLink(user, topAlbum)
        };
    }

    // Fallback to the latest track if no release metadata is present
    const latestMeta = listens[0]?.track_metadata;
    if (latestMeta?.track_name && latestMeta?.artist_name) {
        return {
            title: latestMeta.track_name,
            artist: latestMeta.artist_name,
            link: buildListenBrainzLink(user)
        };
    }

    return null;
};

const Interests = () => {
    const [listening, setListening] = useState(null);
    const [listeningLoading, setListeningLoading] = useState(true);

    useEffect(() => {
        const controller = new AbortController();
        const user = config.listenbrainzUser;

        const fetchListenBrainz = async () => {
            try {
                const result =
                    (await fetchTopReleaseFromStats(user, 'week', controller.signal)) ||
                    (await fetchTopReleaseFromStats(user, 'month', controller.signal)) ||
                    (await fetchTopFromRecentListens(user, controller.signal));

                if (!controller.signal.aborted) {
                    setListening(result);
                }
            } catch (error) {
                if (error.name !== 'AbortError') {
                    console.error('Error fetching ListenBrainz data:', error);
                }
            } finally {
                if (!controller.signal.aborted) {
                    setListeningLoading(false);
                }
            }
        };

        fetchListenBrainz();

        return () => controller.abort();
    }, []);

    const playingUrl =
        playingData?.url ||
        (playingData?.game_id
            ? `https://store.steampowered.com/app/${playingData.game_id}`
            : null);

    const platformLabel =
        playingData?.platform === 'playstation'
            ? 'PlayStation'
            : playingData?.platform === 'steam'
                ? 'Steam'
                : null;

    return (
        <section id="interests" className="content-section text-center">
            <div className="container">
                <div className="row">
                    <div className="col-lg-8 col-offset-2">
                        <h2>What I'm Into</h2>
                        <div className="grid-2">
                            <div className="panel">
                                <div className="panel-heading">
                                    <h3>Reading</h3>
                                </div>
                                <div className="panel-body">
                                    {readingData && readingData.title ? (
                                        <>
                                            Currently turning pages of <a href={readingData.link} target="_blank" rel="noopener noreferrer">"{readingData.title}"</a> by {readingData.author}
                                        </>
                                    ) : (
                                        "Taking a break from the bookshelf..."
                                    )}
                                </div>
                            </div>
                            <div className="panel">
                                <div className="panel-heading">
                                    <h3>Playing</h3>
                                </div>
                                <div className="panel-body">
                                    {playingData && playingData.title ? (
                                        <>
                                            {"Currently playing "}
                                            {playingUrl ? (
                                                <a href={playingUrl} target="_blank" rel="noopener noreferrer">
                                                    "{playingData.title}"
                                                </a>
                                            ) : (
                                                `"${playingData.title}"`
                                            )}
                                            {platformLabel && ` on ${platformLabel}`}
                                        </>
                                    ) : (
                                        "Taking a break from the controllers..."
                                    )}
                                </div>
                            </div>
                            <div className="panel">
                                <div className="panel-heading">
                                    <h3>Listening</h3>
                                </div>
                                <div className="panel-body">
                                    {listeningLoading ? (
                                        "Loading..."
                                    ) : listening ? (
                                        <>
                                            On repeat: <a href={listening.link} target="_blank" rel="noopener noreferrer">"{listening.title}"</a> by {listening.artist}
                                        </>
                                    ) : (
                                        "Taking a break from the headphones..."
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};

export default Interests;
