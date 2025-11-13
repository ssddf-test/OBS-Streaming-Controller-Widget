(function() {
    'use strict';

    // ====== 状態管理 ======
    let socket = null;
    let connected = false;
    let streaming = false;
    let streamStartTime = null;
    let streamTimerInterval = null;

    // ====== localStorageに置き換えられた設定の取得と保存 ======

    // 設定を取得する（GM_getValueの代替）
    const getConfig = () => {
        // localStorageから値を取得。JSON文字列として保存されている場合はパースする。
        const getLocalStorageValue = (key, defaultValue) => {
            const value = localStorage.getItem(key);
            if (value === null) return defaultValue;
            try {
                // 'true', 'false' などの文字列をブール値として扱う
                if (value === 'true') return true;
                if (value === 'false') return false;
                return value;
            } catch (e) {
                return value;
            }
        };

        return {
            wsUrl: getLocalStorageValue('ws_url', 'ws://127.0.0.1:4455'),
            password: getLocalStorageValue('ws_password', ''),
            useAuth: getLocalStorageValue('use_auth', false),
            streamType: getLocalStorageValue('stream_type', 'rtmp'),
            rtmpUrl: getLocalStorageValue('rtmp_url', ''),
            rtmpKey: getLocalStorageValue('rtmp_key', ''),
            whipUrl: getLocalStorageValue('whip_url', ''),
            whipBearer: getLocalStorageValue('whip_bearer', '')
        };
    };

    // 設定を保存する（GM_setValueの代替）
    const saveConfig = (config) => {
        // localStorageに文字列として保存
        localStorage.setItem('ws_url', config.wsUrl);
        localStorage.setItem('ws_password', config.password);
        localStorage.setItem('use_auth', config.useAuth.toString()); // Booleanを文字列に
        localStorage.setItem('stream_type', config.streamType);
        localStorage.setItem('rtmp_url', config.rtmpUrl);
        localStorage.setItem('rtmp_key', config.rtmpKey);
        localStorage.setItem('whip_url', config.whipUrl);
        localStorage.setItem('whip_bearer', config.whipBearer);
        // 最小化設定 'minimized' は削除
    };

    // ====== DOM要素の取得 ======
    const ui = document.getElementById("obs-controller");
    const wsUrlEl = document.getElementById("ws-url");
    const passwordEl = document.getElementById("ws-password");
    const authSelectEl = document.getElementById("auth-select");
    const rtmpUrlEl = document.getElementById("rtmp-url");
    const rtmpKeyEl = document.getElementById("rtmp-key");
    const whipUrlEl = document.getElementById("whip-url");
    const whipBearerEl = document.getElementById("whip-bearer");
    const connectBtn = document.getElementById("connect-btn");
    const toggleBtn = document.getElementById("toggle-btn");
    const statusEl = document.getElementById("obs-status");
    // const miniStatusEl = document.getElementById("mini-status"); // 削除
    // const minimizeBtn = document.getElementById("minimize-btn"); // 削除
    const protocolToggleBtn = document.getElementById("protocol-toggle-btn");
    const rtmpSettings = document.getElementById("rtmp-settings");
    const whipSettings = document.getElementById("whip-settings");
    const streamTimeEl = document.getElementById("stream-time");
    // const miniStreamTimeEl = document.getElementById("mini-stream-time"); // 削除

    let currentStreamType = 'rtmp';

    // ====== 初期化 ======
    const init = () => {
        const config = getConfig();
        wsUrlEl.value = config.wsUrl;
        passwordEl.value = config.password;
        // select要素に値を設定するときは文字列にする
        authSelectEl.value = config.useAuth.toString(); 
        rtmpUrlEl.value = config.rtmpUrl;
        rtmpKeyEl.value = config.rtmpKey;
        whipUrlEl.value = config.whipUrl;
        whipBearerEl.value = config.whipBearer;
        currentStreamType = config.streamType;

        if (config.useAuth) {
            passwordEl.style.display = 'block';
        }

        updateStreamTypeUI();
    };

    // ====== 配信タイプ切り替え ======
    const updateStreamTypeUI = () => {
        rtmpSettings.classList.remove('active');
        whipSettings.classList.remove('active');

        if (currentStreamType === 'rtmp') {
            rtmpSettings.classList.add('active');
            protocolToggleBtn.textContent = 'RTMP';
            protocolToggleBtn.classList.remove('whip');
        } else {
            whipSettings.classList.add('active');
            protocolToggleBtn.textContent = 'WHIP';
            protocolToggleBtn.classList.add('whip');
        }

        saveInputs();
    };

    protocolToggleBtn.addEventListener('click', () => {
        if (streaming) {
            alert('配信中はプロトコルを変更できません');
            return;
        }
        currentStreamType = currentStreamType === 'rtmp' ? 'whip' : 'rtmp';
        updateStreamTypeUI();
    });

    // ====== イベントリスナー ======
    authSelectEl.addEventListener("change", () => {
        const useAuth = authSelectEl.value === 'true';
        passwordEl.style.display = useAuth ? 'block' : 'none';
        saveInputs();
    });

    const saveInputs = () => {
        saveConfig({
            wsUrl: wsUrlEl.value,
            password: passwordEl.value,
            useAuth: authSelectEl.value === 'true',
            streamType: currentStreamType,
            rtmpUrl: rtmpUrlEl.value,
            rtmpKey: rtmpKeyEl.value,
            whipUrl: whipUrlEl.value,
            whipBearer: whipBearerEl.value
        });
    };

    [wsUrlEl, passwordEl, rtmpUrlEl, rtmpKeyEl, whipUrlEl, whipBearerEl].forEach(el => {
        el.addEventListener('change', saveInputs);
    });

    // ====== OBS接続 ======
    connectBtn.addEventListener("click", () => {
        if (connected) {
            disconnectFromOBS();
        } else {
            connectToOBS();
        }
    });

    const connectToOBS = () => {
        const url = wsUrlEl.value;
        const useAuth = authSelectEl.value === 'true';

        socket = new WebSocket(url);

        socket.onopen = () => {
            console.log("OBS WebSocket接続成功");
        };

        socket.onmessage = async (event) => {
            const data = JSON.parse(event.data);
            await handleMessage(data, useAuth);
        };

        socket.onerror = (error) => {
            console.error("WebSocket接続エラー:", error);
            updateConnectionStatus(false);
            alert("OBSとの接続に失敗しました");
        };

        socket.onclose = () => {
            console.log("WebSocket接続切断");
            updateConnectionStatus(false);
        };
    };

    const disconnectFromOBS = () => {
        if (socket) {
            socket.close();
            socket = null;
        }
        updateConnectionStatus(false);
    };

    // ====== メッセージ処理 ======
    const handleMessage = async (data, useAuth) => {
        if (data.op === 0) {
            if (useAuth && data.d.authentication) {
                // CryptoJSがグローバルスコープにあることを期待
                const auth = await generateAuth(data.d.authentication, passwordEl.value); 
                sendMessage({
                    op: 1,
                    d: {
                        rpcVersion: 1,
                        authentication: auth
                    }
                });
            } else {
                sendMessage({
                    op: 1,
                    d: {
                        rpcVersion: 1
                    }
                });
            }
        } else if (data.op === 2) {
            console.log("認証成功");
            updateConnectionStatus(true);
            getStreamStatus();
        } else if (data.op === 7) {
            handleResponse(data);
        } else if (data.op === 5) {
            handleEvent(data);
        }
    };

    // ====== 認証トークン生成 ======
    // CryptoJSがグローバルスコープにあることを前提
    const generateAuth = async (authInfo, password) => {
        if (!password) return undefined;
        // SHA256ハッシュの計算にCryptoJSを使用
        const secret = CryptoJS.SHA256(password + authInfo.salt).toString(CryptoJS.enc.Base64);
        const auth = CryptoJS.SHA256(secret + authInfo.challenge).toString(CryptoJS.enc.Base64);
        return auth;
    };

    // ====== メッセージ送信、リクエスト処理、イベント処理（変更なし）... ======

    const sendMessage = (message) => {
        if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(message));
        }
    };

    const sendRequest = (requestType, requestData = {}) => {
        const requestId = Math.random().toString(36).substr(2, 9);
        sendMessage({
            op: 6,
            d: {
                requestType: requestType,
                requestId: requestId,
                requestData: requestData
            }
        });
    };

    // ====== レスポンス処理 ======
    const handleResponse = (data) => {
        const { requestType, requestStatus, responseData } = data.d;

        if (requestType === 'GetStreamStatus') {
            streaming = responseData.outputActive;
            updateStreamButton();
        } else if (requestType === 'StartStream') {
            if (requestStatus.result) {
                streaming = true;
                updateStreamButton();
            }
        } else if (requestType === 'StopStream') {
            if (requestStatus.result) {
                streaming = false;
                updateStreamButton();
            }
        }
    };

    // ====== イベント処理 ======
    const handleEvent = (data) => {
        const eventType = data.d.eventType;
        if (eventType === 'StreamStateChanged') {
            streaming = data.d.eventData.outputActive;
            updateStreamButton();
        }
    };

    // ====== 配信制御 ======
    toggleBtn.addEventListener("click", () => {
        if (!connected) {
            alert("OBSと接続されていません");
            return;
        }

        if (currentStreamType === 'rtmp') {
            if (!rtmpUrlEl.value || !rtmpKeyEl.value) {
                alert("RTMP URLとストリームキーを入力してください");
                return;
            }
        } else {
            if (!whipUrlEl.value) {
                alert("WHIP URLを入力してください");
                return;
            }
        }

        if (!streaming) {
            startStreaming();
        } else {
            stopStreaming();
        }
    });

    const startStreaming = () => {
        if (currentStreamType === 'rtmp') {
            sendRequest('SetStreamServiceSettings', {
                streamServiceType: 'rtmp_custom',
                streamServiceSettings: {
                    server: rtmpUrlEl.value,
                    key: rtmpKeyEl.value
                }
            });
        } else {
            const whipSettings = {
                server: whipUrlEl.value
            };

            if (whipBearerEl.value) {
                whipSettings.bearer_token = whipBearerEl.value;
            }

            sendRequest('SetStreamServiceSettings', {
                streamServiceType: 'whip_custom',
                streamServiceSettings: whipSettings
            });
        }

        setTimeout(() => {
            sendRequest('StartStream');
        }, 300);
    };

    const stopStreaming = () => {
        sendRequest('StopStream');
    };

    const getStreamStatus = () => {
        sendRequest('GetStreamStatus');
    };

    // ====== UI更新 ======
    const updateConnectionStatus = (isConnected) => {
        connected = isConnected;

        if (isConnected) {
            statusEl.classList.add('connected');
            // miniStatusEl.style.background = '#0f0'; // 削除
            // miniStatusEl.style.boxShadow = '0 0 8px #0f0'; // 削除
            connectBtn.textContent = 'OBS切断';
            connectBtn.classList.add('connected');
            rtmpUrlEl.disabled = false;
            rtmpKeyEl.disabled = false;
            whipUrlEl.disabled = false;
            whipBearerEl.disabled = false;
            toggleBtn.disabled = false;
            protocolToggleBtn.disabled = false;
        } else {
            statusEl.classList.remove('connected');
            // miniStatusEl.style.background = '#666'; // 削除
            // miniStatusEl.style.boxShadow = 'none'; // 削除
            connectBtn.textContent = 'OBS接続';
            connectBtn.classList.remove('connected');
            rtmpUrlEl.disabled = true;
            rtmpKeyEl.disabled = true;
            whipUrlEl.disabled = true;
            whipBearerEl.disabled = true;
            toggleBtn.disabled = true;
            protocolToggleBtn.disabled = true;
        }
    };

    const updateStreamButton = () => {
        if (streaming) {
            toggleBtn.textContent = '配信停止';
            toggleBtn.classList.add('streaming');
            protocolToggleBtn.disabled = true;
            statusEl.classList.add('streaming');
            startStreamTimer();
        } else {
            toggleBtn.textContent = '配信開始';
            toggleBtn.classList.remove('streaming');
            protocolToggleBtn.disabled = false;
            statusEl.classList.remove('streaming');
            stopStreamTimer();
        }
    };

    // ====== 配信時間タイマー ======
    const startStreamTimer = () => {
        streamStartTime = Date.now();
        streamTimeEl.classList.remove('hidden');
        // miniStreamTimeEl.classList.remove('hidden'); // 削除

        updateStreamTime();
        streamTimerInterval = setInterval(updateStreamTime, 1000);
    };

    const stopStreamTimer = () => {
        if (streamTimerInterval) {
            clearInterval(streamTimerInterval);
            streamTimerInterval = null;
        }
        streamStartTime = null;
        streamTimeEl.classList.add('hidden');
        // miniStreamTimeEl.classList.add('hidden'); // 削除
        streamTimeEl.textContent = '00:00:00';
        // miniStreamTimeEl.textContent = '00:00:00'; // 削除
    };

    const updateStreamTime = () => {
        if (!streamStartTime) return;

        const elapsed = Math.floor((Date.now() - streamStartTime) / 1000);
        const hours = Math.floor(elapsed / 3600);
        const minutes = Math.floor((elapsed % 3600) / 60);
        const seconds = elapsed % 60;

        const timeStr = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        streamTimeEl.textContent = timeStr;
        // miniStreamTimeEl.textContent = timeStr; // 削除
    };

    // ====== 最小化機能関連の削除:
    // minimizeBtn.addEventListener("click", () => { ... }); // 削除
    // if (localStorage.getItem('minimized') === 'true') { ... } // 削除
    // =========================================================

    // ====== 起動 ======
    init();

    // ====== ドラッグ機能 (画面内制限付き) ======
    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;

    // 保存された位置を復元
    const savedX = localStorage.getItem('pos_x');
    const savedY = localStorage.getItem('pos_y');

    if (savedX !== null && savedY !== null) {
        // 数値に変換
        const posX = parseFloat(savedX);
        const posY = parseFloat(savedY);

        const rect = ui.getBoundingClientRect();
        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);

        const constrainedX = Math.max(0, Math.min(posX, maxX));
        const constrainedY = Math.max(0, Math.min(posY, maxY));

        // OBSでのドラッグ操作を可能にするため、スタイルを調整
        ui.style.left = constrainedX + 'px';
        ui.style.top = constrainedY + 'px';
        ui.style.right = 'auto'; // right設定はクリア
        ui.style.position = 'absolute'; // fixedからabsoluteに変更
    } else {
        // 初期位置として右上に配置
        ui.style.position = 'absolute'; 
        ui.style.right = '20px';
        ui.style.top = '20px';
    }

    // マウスドラッグ
    ui.addEventListener('mousedown', (e) => {
        if (['INPUT', 'BUTTON', 'SELECT'].includes(e.target.tagName) || e.target.closest('button')) {
            return;
        }

        isDragging = true;
        const rect = ui.getBoundingClientRect();
        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;
        ui.classList.add('dragging');
        e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;

        const rect = ui.getBoundingClientRect();
        let newX = e.clientX - offsetX;
        let newY = e.clientY - offsetY;

        // 画面内に収める
        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);

        newX = Math.max(0, Math.min(newX, maxX));
        newY = Math.max(0, Math.min(newY, maxY));

        ui.style.left = newX + 'px';
        ui.style.top = newY + 'px';
        ui.style.right = 'auto';
    });

    document.addEventListener('mouseup', () => {
        if (!isDragging) return;

        isDragging = false;
        ui.classList.remove('dragging');

        const rect = ui.getBoundingClientRect();
        // localStorageに保存
        localStorage.setItem('pos_x', rect.left.toString());
        localStorage.setItem('pos_y', rect.top.toString());
    });

    // タッチドラッグ（ロジックは最小限で維持）
    ui.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        if (['INPUT', 'BUTTON', 'SELECT'].includes(e.target.tagName) || e.target.closest('button')) {
            return;
        }

        const touch = e.touches[0];
        const rect = ui.getBoundingClientRect();
        isDragging = true;
        offsetX = touch.clientX - rect.left;
        offsetY = touch.clientY - rect.top;
        ui.classList.add('dragging');
    });

    document.addEventListener('touchmove', (e) => {
        if (!isDragging || e.touches.length !== 1) return;

        e.preventDefault();
        const touch = e.touches[0];
        const rect = ui.getBoundingClientRect();

        let newX = touch.clientX - offsetX;
        let newY = touch.clientY - offsetY;

        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);

        newX = Math.max(0, Math.min(newX, maxX));
        newY = Math.max(0, Math.min(newY, maxY));

        ui.style.left = newX + 'px';
        ui.style.top = newY + 'px';
        ui.style.right = 'auto';
    }, { passive: false });

    document.addEventListener('touchend', () => {
        if (!isDragging) return;

        isDragging = false;
        ui.classList.remove('dragging');

        const rect = ui.getBoundingClientRect();
        // localStorageに保存
        localStorage.setItem('pos_x', rect.left.toString());
        localStorage.setItem('pos_y', rect.top.toString());
    });

    // ウィンドウリサイズ対応
    window.addEventListener('resize', () => {
        const rect = ui.getBoundingClientRect();
        const maxX = Math.max(0, window.innerWidth - rect.width);
        const maxY = Math.max(0, window.innerHeight - rect.height);

        if (rect.left > maxX || rect.top > maxY) {
            const newX = Math.max(0, Math.min(rect.left, maxX));
            const newY = Math.max(0, Math.min(rect.top, maxY));

            ui.style.left = newX + 'px';
            ui.style.top = newY + 'px';
            ui.style.right = 'auto';

            localStorage.setItem('pos_x', newX.toString());
            localStorage.setItem('pos_y', newY.toString());
        }
    });
})();