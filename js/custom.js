document.addEventListener('DOMContentLoaded', function () {
    // Active nav link
    var current = location.pathname.split("/").pop();
    document.querySelectorAll('.nav-link').forEach(function (link) {
        var linkPath = link.getAttribute('href').split("/").pop();
        if (linkPath === current) {
            link.classList.add('active');
            link.setAttribute('aria-current', 'page');
        } else {
            link.classList.remove('active');
            link.removeAttribute('aria-current');
        }
    });

    // Video overlay
    const liveOverlay = document.querySelector('.live-overlay');
    const closeOverlayButton = document.querySelector('.close-overlay');
    if (closeOverlayButton) {
        closeOverlayButton.addEventListener('click', () => {
            liveOverlay.style.display = 'none';
        });
    }
});

// ===================== AUDIO PLAYER =====================
const audio = document.getElementById('audio');
const playPauseButton = document.getElementById('playPause');
const seekBar = document.getElementById('seekBar');
const currentTimeDisplay = document.getElementById('currentTime');
const durationDisplay = document.getElementById('duration');
const nextButton = document.getElementById('next');
const prevButton = document.getElementById('prev');
const thumbnailImg = document.getElementById('thumbnail-img');
const playlistContainer = document.getElementById('playlist-songs');

// The cover sits on a record that turns while a song plays.
const vinyl = document.createElement('div');
vinyl.className = 'vinyl';
const disc = document.createElement('div');
disc.className = 'disc';
thumbnailImg.before(vinyl);
disc.append(thumbnailImg);
vinyl.append(disc);
audio.addEventListener('playing', () => vinyl.classList.add('spinning'));
['pause', 'ended', 'waiting', 'emptied'].forEach(n => audio.addEventListener(n, () => vinyl.classList.remove('spinning')));

// Icons live in one small file instead of a 255 KB icon font.
function setIcon(button, name) {
    button.querySelector('use').setAttribute('href', '/images/player-icons.svg#' + name);
}

function showPlaying(on) {
    setIcon(playPauseButton, on ? 'pause' : 'play');
    playPauseButton.setAttribute('aria-label', on ? 'Pause' : 'Play');
}

// The covers are up to 1200px for the jukebox and shown at 110-170px here, so
// the footer asks for a 340px copy. A new song has none until somebody makes
// one, and then the full cover is used, which is what always happened.
function showCover(src) {
    if (!src) return;
    const small = /^(data:|https?:)/.test(src) ? src
        : '/images/player/' + src.split('/').pop().replace(/\.[a-z]+$/i, '') + '.jpg';
    thumbnailImg.onerror = () => { thumbnailImg.onerror = null; thumbnailImg.src = src; };
    thumbnailImg.src = small;
}

let songs = [];
let currentSongIndex = 0;
let userHasInteracted = false;

function formatTime(time) {
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes}:${seconds < 10 ? '0' + seconds : seconds}`;
}

function updatePlaylistUI() {
    document.querySelectorAll('#playlist-songs li').forEach((item, index) => {
        item.classList.toggle('active', index === currentSongIndex);
    });
}

function changeSong(index, shouldPlay = true) {
    if (index >= 0 && index < songs.length) {
        currentSongIndex = index;
        audio.src = songs[index].src;
        showCover(songs[index].thumbnail);
        updatePlaylistUI();
        if (shouldPlay && userHasInteracted) audio.play();
        showPlaying(shouldPlay && userHasInteracted);
    }
}

function buildPlaylist(data) {
    // Footer player only handles audio files — skip link-based (YouTube/Spotify) tracks.
    songs = (data.songs || []).filter(s => s && s.src);
    playlistContainer.innerHTML = '';
    if (!songs.length) return;
    songs.forEach((song, index) => {
        const li = document.createElement('li');
        li.textContent = song.title;
        li.setAttribute('data-src', song.src);
        li.setAttribute('data-thumbnail', song.thumbnail);
        if (index === 0) li.classList.add('active');
        li.addEventListener('click', () => changeSong(index, userHasInteracted));
        playlistContainer.appendChild(li);
    });
    // Load first song
    audio.src = songs[0].src;
    showCover(songs[0].thumbnail);
    showPlaying(false);
}

// Load playlist from JSON
fetch('/playlist.json')
    .then(r => r.json())
    .then(data => buildPlaylist(data))
    .catch(err => console.error('Error loading playlist:', err));

// Player controls
playPauseButton.addEventListener('click', () => {
    userHasInteracted = true;
    if (audio.paused) {
        audio.play();
        showPlaying(true);
    } else {
        audio.pause();
        showPlaying(false);
    }
});

audio.addEventListener('timeupdate', () => {
    seekBar.value = (audio.currentTime / audio.duration) * 100;
    currentTimeDisplay.textContent = formatTime(audio.currentTime);
});

audio.addEventListener('loadedmetadata', () => {
    durationDisplay.textContent = formatTime(audio.duration);
});

seekBar.addEventListener('input', () => {
    audio.currentTime = (seekBar.value / 100) * audio.duration;
});

nextButton.addEventListener('click', () => changeSong(currentSongIndex + 1, userHasInteracted));
prevButton.addEventListener('click', () => changeSong(currentSongIndex - 1, userHasInteracted));

// ===================== VOLUME SLIDER =====================
const volumeButton = document.getElementById('volume');

const volumeSlider = document.createElement('input');
volumeSlider.type = 'range';
volumeSlider.id = 'volumeBar';
volumeSlider.min = 0;
volumeSlider.max = 1;
volumeSlider.step = 0.01;
volumeSlider.value = 1;
volumeSlider.setAttribute('aria-label', 'Volume');
volumeSlider.style.cssText = 'width:80px; margin:0 8px; display:none; accent-color:#fff;';
volumeButton.parentNode.insertBefore(volumeSlider, volumeButton.nextSibling);

volumeButton.addEventListener('click', () => {
    volumeSlider.style.display = volumeSlider.style.display === 'none' ? 'inline-block' : 'none';
    volumeButton.setAttribute('aria-expanded', String(volumeSlider.style.display !== 'none'));
});

volumeSlider.addEventListener('input', () => {
    audio.volume = volumeSlider.value;
    setIcon(volumeButton, audio.volume === 0 ? 'mute' : audio.volume < 0.5 ? 'low' : 'vol');
});

// ===================== PLAYLIST TOGGLE =====================
const playlistButton = document.getElementById('playlist');
const playlistEl = document.querySelector('.playlist');

playlistButton.addEventListener('click', () => {
    playlistEl.style.display = playlistEl.style.display === 'block' ? 'none' : 'block';
    playlistButton.setAttribute('aria-expanded', String(playlistEl.style.display === 'block'));
});
