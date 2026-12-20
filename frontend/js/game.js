console.log("GAME JS LOADED");


const API_BASE_URL = "/api";


const token =
    localStorage.getItem(
        "access_token"
    );


const sessionId =
    localStorage.getItem(
        "session_id"
    );


let gameType = null;
let targetTextValue = "";
let localProgress = 0;
let charSpans = [];

function setTargetText(text) {
    if (!text || text === targetTextValue) return;
    targetTextValue = text;
    const el = document.getElementById("targetText");
    el.innerHTML = "";
    charSpans = [];
    for (const ch of text) {
        const span = document.createElement("span");
        span.className = "char";
        span.textContent = ch;
        el.appendChild(span);
        charSpans.push(span);
    }
    paintChars();
}

function paintChars() {
    charSpans.forEach(function (span, i) {
        span.classList.toggle("done", i < localProgress);
        span.classList.toggle("current", i === localProgress);
    });
    const cur = charSpans[localProgress];
    if (cur) cur.scrollIntoView({ block: "nearest" });
}
let currentUserId = null;
let hostId = null;
let guestId = null;


if (!token) {

    window.location.href =
        "index.html";

}


if (!sessionId) {

    alert(
        "Game session not found."
    );

    window.location.href =
        "dashboard.html";

}

async function loadGameSession() {

    try {

        const response =
            await fetch(
                `${API_BASE_URL}/rooms/sessions/${sessionId}`,
                {
                    method: "GET",

                    headers: {
                        "Authorization":
                            `Bearer ${token}`
                    }
                }
            );


        const data =
            await response.json();


        console.log(
            "Game session:",
            data
        );


        if (!response.ok) {

            throw new Error(
                data.detail ||
                "Failed to load game session"
            );

        }


        /*
            Save game type
        */

        gameType =
            data.game_type;
        /*
            Update target text
        */

        const targetTextElement =
            document.getElementById(
                "targetText"
            );


        setTargetText(data.target_text);


        /*
            Player IDs
        */

        console.log(
            "Host ID:",
            data.host_id
        );

        console.log(
            "Guest ID:",
            data.guest_id
        );


        /*
            Session ID
        */

        console.log(
            "Session ID:",
            data.session_id
        );

    }

    catch (error) {

        console.error(
            "Load game session error:",
            error
        );

        alert(
            error.message
        );

    }

}

const timerElement =
    document.getElementById(
        "timer"
    );


const typingInput =
    document.getElementById(
        "typingInput"
    );
typingInput.disabled = true;
document.getElementById("targetText").addEventListener("click", function () { typingInput.focus(); });
const countdownOverlay =
    document.getElementById(
        "countdownOverlay"
    );

const countdownText =
    document.getElementById(
        "countdownText"
    );
function startCountdown() {

    return new Promise(function (resolve) {

        let count = 3;

        countdownOverlay.style.display =
            "flex";

        countdownText.innerText =
            count;

        const countdownInterval =
            setInterval(function () {

                count--;

                if (count > 0) {

                    countdownText.innerText =
                        count;

                }

                else {

                    clearInterval(
                        countdownInterval
                    );

                    countdownText.innerText =
                        "GO!";

                    setTimeout(function () {

                        countdownOverlay.style.display =
                            "none";

                        typingInput.disabled =
                            false;

                        typingInput.focus();

                        resolve();

                    }, 700);

                }

            }, 1000);

    });

}

const targetTextElement =
    document.getElementById(
        "targetText"
    );




const yourProgressText =
    document.getElementById(
        "yourProgressText"
    );


const gameMessage =
    document.getElementById(
        "gameMessage"
    );
/*
    =========================
    GAME DATA
=========================
*/

const targetText =
    targetTextElement.innerText;


let timeLeft = 60;




loadGameSession();
/*
    =========================
    HTTP POLLING GAMEPLAY
    (replaces WebSocket: Vercel
    serverless cannot hold
    persistent connections)
    =========================
*/

const roomCode =
    localStorage.getItem("room_code");

let pollTimer = null;
let countdownStarted = false;
let gameOverHandled = false;
let typingChain = Promise.resolve();
let previousInputLength = 0;
let pendingText = "";
let flushTimer = null;

let typingInFlight = false;
function flushTyping() {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    // Coalesce: while a request is in flight, keep accumulating instead
    // of queueing many small batches behind it. The final batch (which
    // decides the winner) then goes out immediately after, not seconds
    // later at the end of a long queue.
    if (!pendingText || typingInFlight) {
        return;
    }
    const text = pendingText;
    pendingText = "";
    typingInFlight = true;
    sendChar(text).finally(function () {
        typingInFlight = false;
        if (pendingText) flushTyping();
    });
}

function authHeaders() {
    return {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
    };
}

function renderState(state) {

    currentUserId = state.user_id;
    localStorage.setItem("user_id", currentUserId);
    hostId = state.host_id;
    guestId = state.guest_id;
    if (state.game_type) {
        gameType = state.game_type;
    }

    const iAmHost = currentUserId === hostId;

    const player1Name = document.getElementById("player1Name");
    const player2Name = document.getElementById("player2Name");
    player1Name.innerText = iAmHost ? state.host_username : state.guest_username;
    player2Name.innerText = iAmHost ? state.guest_username : state.host_username;

    if (state.target_text) setTargetText(state.target_text);
    const textLength = targetTextValue.length || 1;

    const serverProgress = iAmHost ? state.player1_progress : state.player2_progress;
    if (serverProgress > localProgress) { localProgress = serverProgress; paintChars(); }
    const myProgress = Math.max(serverProgress, localProgress);
    const opponentProgressValue = iAmHost ? state.player2_progress : state.player1_progress;
    const myPercent = Math.min((myProgress / textLength) * 100, 100);
    const opponentPercent = Math.min((opponentProgressValue / textLength) * 100, 100);

    yourProgressText.innerText = `${Math.floor(myPercent)}%`;
    document.getElementById("opponentProgressText").innerText =
        `${Math.floor(opponentPercent)}%`;

    // Opponent position marker on the passage (orange).
    charSpans.forEach(function (span, i) {
        span.classList.toggle("opponent", i === opponentProgressValue);
    });

    // Correct/wrong feedback is painted directly on the passage now.

    // Both players present -> shared countdown (server sets the end time
    // the first time both are seen, so both screens stay in sync).
    // Countdown already over (e.g. refresh mid-game, opponent may no
    // longer be polling): never leave the "3" overlay stuck.
    if (state.countdown_ends_at &&
        state.server_now >= state.countdown_ends_at - 300 &&
        !state.game_over) {
        countdownStarted = true;
        countdownOverlay.style.display = "none";
        if (typingInput.disabled) {
            typingInput.disabled = false;
            typingInput.focus();
        }
    } else if (!countdownStarted && state.both_connected && state.countdown_ends_at) {
        countdownStarted = true;
        const remainingMs =
            state.countdown_ends_at - state.server_now;
        if (remainingMs > 300) {
            startCountdown();
        } else {
            // Refresh mid-game: countdown already finished on the
            // server, so hide the overlay instead of leaving "3" stuck.
            countdownOverlay.style.display = "none";
            typingInput.disabled = false;
            typingInput.focus();
        }
    }

    if (state.game_over && !gameOverHandled) {
        gameOverHandled = true;
        handleGameOver(state);
    }
}

async function handleGameOver(state) {

    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }

    typingInput.disabled = true;

    gameMessage.innerText =
        state.winner_id === currentUserId
            ? "🏆 YOU WIN!"
            : "💀 YOU LOSE!";

    try {
        const response = await fetch(
            `${API_BASE_URL}/rooms/${encodeURIComponent(roomCode)}/result`,
            {
                method: "GET",
                headers: { "Authorization": `Bearer ${token}` }
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.detail || "Failed to load game result"
            );
        }

        localStorage.setItem("game_result", JSON.stringify(result));
        window.location.href = "result.html";
    } catch (error) {
        console.error("Result loading error:", error);
        alert(error.message);
    }
}

async function pollState() {
    if (!roomCode || gameOverHandled) {
        return;
    }
    try {
        const response = await fetch(
            `${API_BASE_URL}/rooms/${encodeURIComponent(roomCode)}/state`,
            {
                method: "GET",
                headers: { "Authorization": `Bearer ${token}` }
            }
        );
        if (!response.ok) {
            return;
        }
        renderState(await response.json());
    } catch (error) {
        console.error("State polling error:", error);
    }
}

function startPolling() {
    pollState();
    pollTimer = setInterval(pollState, 300);
}

startPolling();

/*
    =========================
    SEND TYPING
    =========================
*/

async function sendChar(char) {
    try {
        const response = await fetch(
            `${API_BASE_URL}/rooms/${encodeURIComponent(roomCode)}/typing`,
            {
                method: "POST",
                headers: authHeaders(),
                body: JSON.stringify({ text: char })
            }
        );
        if (!response.ok) {
            return;
        }
        renderState(await response.json());
    } catch (error) {
        console.error("Typing send error:", error);
    }
}

function processAdded(added) {
    if (!added) return;
    for (const ch of added) {
        const expected = targetTextValue[localProgress];
        const matches = expected !== undefined && (
            ch.toLowerCase() === expected.toLowerCase() ||
            (/\s/.test(ch) && /\s/.test(expected))
        );
        if (localProgress < targetTextValue.length && matches) {
            localProgress += 1;
            pendingText += expected;
        } else if (charSpans[localProgress]) {
            const span = charSpans[localProgress];
            span.classList.add("wrong");
            setTimeout(() => span.classList.remove("wrong"), 300);
        }
    }
    paintChars();
    if (pendingText.length >= 12) {
        flushTyping();
    } else if (!flushTimer) {
        flushTimer = setTimeout(flushTyping, 80);
    }
}

// Phone keyboards (autocorrect/composition) rewrite the hidden input's
// value, so diffing value length misread the second character as wrong.
// Take characters directly from beforeinput and keep the input empty.
let lastComposition = "";
typingInput.addEventListener("beforeinput", function (e) {
    if (!e.data) return;
    e.preventDefault();
    if (e.inputType === "insertCompositionText") {
        const added = e.data.startsWith(lastComposition)
            ? e.data.slice(lastComposition.length)
            : e.data.slice(-1);
        lastComposition = e.data;
        processAdded(added);
    } else {
        lastComposition = "";
        processAdded(e.data);
    }
    typingInput.value = "";
    previousInputLength = 0;
});
typingInput.addEventListener("compositionend", function () {
    lastComposition = "";
    typingInput.value = "";
    previousInputLength = 0;
});
typingInput.addEventListener("input", function () {
    // Fallback for browsers without beforeinput data.
    const typedText = typingInput.value;
    if (typedText.length > previousInputLength) {
        processAdded(typedText.slice(previousInputLength));
    }
    typingInput.value = "";
    previousInputLength = 0;
});
