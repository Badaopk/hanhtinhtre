// =================================================================
// --- SERVER TRUNG TÂM: HÀNH TINH MƠ ƯỚC (MASTER CORE 2026) ---
// =================================================================
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require("socket.io");
const session = require('express-session');
const bcrypt = require('bcrypt');

// --- IMPORT DỮ LIỆU & LOGIC ---
const { tests, maths } = require('./question-data.js');
const MonopolyGame = require('./monopoly-logic.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// --- CẤU HÌNH MIDDLEWARE ---
const sessionMiddleware = session({
    secret: 'hanh-tinh-mo-uoc-bi-mat-vinh-cuu-2026',
    resave: false,
    saveUninitialized: true,
    cookie: { secure: false, maxAge: 24 * 60 * 60 * 1000 } 
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);

app.use(express.json());
app.use(express.static(__dirname));

// --- CƠ SỞ DỮ LIỆU TẠM (RAM) ---
const users = {};
const saltRounds = 10;
let maintenanceMode = false;

// Hàng chờ và phòng game
const waitingPlayers = { chess: null, caro: null };
const mathWaitingPlayers = {};
const gameRooms = {};       
const monopolyGames = {};   

// --- [HỆ THỐNG] KHỞI TẠO ADMIN & NHIỆM VỤ MẪU ---
async function initAdmin() {
    try {
        if (!users['Admin']) {
            const adminPass = await bcrypt.hash("Quoc2007@", saltRounds);
            users['Admin'] = { 
                username: 'Admin', 
                password: adminPass, 
                role: 'admin',
                progress: { 
                    chessLevel: 100, caroLevel: 100, shapeLevel: 50, buildLevel: 100,
                    memoryLevel: 60, englishLevel: 30, score: 999999 
                },
                history: [],
                quests: []
            };
            console.log("✅ [SYSTEM] Admin Ready: Admin / Quoc2007@");
        }
    } catch (e) { console.error("Lỗi tạo Admin:", e); }
}
initAdmin();

// Hàm tạo nhiệm vụ ngẫu nhiên cho bé
function generateDailyQuests() {
    return [
        { id: 'q1', description: 'Thắng 1 trận Cờ Vua', target_count: 1, progress: 0, reward_points: 100, penalty_points: 20, expires_at: Date.now() + 86400000 },
        { id: 'q2', description: 'Hoàn thành 2 Bài Kiểm Tra', target_count: 2, progress: 0, reward_points: 150, penalty_points: 30, expires_at: Date.now() + 86400000 },
        { id: 'q3', description: 'Xây dựng 1 công trình mới', target_count: 1, progress: 0, reward_points: 80, penalty_points: 10, expires_at: Date.now() + 86400000 }
    ];
}

// Cập nhật tiến trình nhiệm vụ
function updateQuestProgress(username, keyword) {
    const user = users[username];
    if (!user || !user.quests) return;
    const quest = user.quests.find(q => q.description.toLowerCase().includes(keyword.toLowerCase()));
    if (quest && quest.progress < quest.target_count) {
        quest.progress++;
        if (quest.progress === quest.target_count) {
            user.progress.score += quest.reward_points;
            user.history.unshift({ activity: `Hoàn thành nhiệm vụ: ${quest.description}`, timestamp: Date.now() });
        }
    }
}

// =================================================================
// --- API ROUTES: XÁC THỰC & THÔNG TIN NGƯỜI DÙNG ---
// =================================================================

app.post('/api/register/parent', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ message: 'Thiếu thông tin.' });
    if (users[username]) return res.status(400).json({ message: 'Tên đã tồn tại.' });
    const hashedPassword = await bcrypt.hash(password, saltRounds);
    const parentCode = `PH${Date.now().toString().slice(-6)}`;
    users[username] = { username, password: hashedPassword, role: 'parent', parentCode, children: [] };
    res.json({ message: `Đăng ký thành công! Mã của bạn: <strong>${parentCode}</strong>` });
});

app.post('/api/register/child', async (req, res) => {
    const { username, password, parentCode } = req.body;
    const parent = Object.values(users).find(u => u.role === 'parent' && u.parentCode === parentCode);
    if (!parent) return res.status(400).json({ message: 'Mã phụ huynh không đúng.' });
    if (users[username]) return res.status(400).json({ message: 'Tên bé đã tồn tại.' });

    const hashedPassword = await bcrypt.hash(password, saltRounds);
    users[username] = { 
        username, password: hashedPassword, role: 'child', parent: parent.username, history: [],
        progress: { chessLevel: 1, caroLevel: 1, shapeLevel: 1, buildLevel: 1, score: 0 },
        quests: generateDailyQuests()
    };
    parent.children.push(username);
    res.json({ message: 'Tạo tài khoản bé thành công!' });
});

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    if (maintenanceMode && username !== 'Admin') return res.status(503).json({ message: 'Máy chủ đang bảo trì.' });
    const user = users[username];
    if (!user || !await bcrypt.compare(password, user.password)) return res.status(401).json({ message: 'Sai thông tin.' });
    req.session.user = { username: user.username, role: user.role };
    res.json({ message: 'Đăng nhập thành công!', user: { username: user.username, role: user.role } });
});

// API lấy thông tin cá nhân cho trang chủ
app.get('/api/me', (req, res) => {
    if (req.session.user) {
        const user = users[req.session.user.username];
        res.json({ username: user.username, role: user.role, score: user.progress?.score || 0 });
    } else {
        res.status(401).json({ message: 'Chưa đăng nhập.' });
    }
});

app.get('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ message: "Đăng xuất thành công" });
});

// =================================================================
// --- API ROUTES: TIẾN ĐỘ, NHIỆM VỤ & QUẢN TRỊ ---
// =================================================================

app.get('/api/user/progress', (req, res) => {
    if (!req.session.user) return res.status(401).json({ message: 'Chưa đăng nhập' });
    const user = users[req.session.user.username];
    res.json(user ? user.progress : {});
});
// API lấy Bảng xếp hạng (Top 10 bé có điểm cao nhất)
app.get('/api/leaderboard', (req, res) => {
    const leaderboard = Object.values(users)
        .filter(u => u.role === 'child') // Chỉ lấy tài khoản của các bé
        .map(u => ({
            username: u.username,
            score: u.progress?.score || 0,
            chessLevel: u.progress?.chessLevel || 1
        }))
        .sort((a, b) => b.score - a.score) // Sắp xếp giảm dần theo điểm
        .slice(0, 10); // Lấy Top 10
    res.json(leaderboard);
});
app.get('/api/quests/my-quests', (req, res) => {
    if (!req.session.user) return res.status(401).json({ message: 'Chưa đăng nhập' });
    const user = users[req.session.user.username];
    if (user.role !== 'child') return res.json({ quests: [] });
    if (!user.quests || user.quests.length === 0) user.quests = generateDailyQuests();
    res.json({ quests: user.quests });
});

app.get('/api/parent/dashboard', (req, res) => {
    if (!req.session.user || req.session.user.role !== 'parent') return res.status(401).json({ message: 'Cấm' });
    const parent = users[req.session.user.username];
    const childrenData = parent.children.map(childName => ({
        username: childName,
        history: users[childName].history || [],
        progress: users[childName].progress || {}
    }));
    res.json({ parentCode: parent.parentCode, children: childrenData });
});

// =================================================================
// --- API ROUTES: WIN LOGIC (Lên cấp & Cộng điểm) ---
// =================================================================
// --- [MỚI] API THẮNG GAME TÌM ĐIỂM KHÁC BIỆT ---
app.post('/api/game/detective-win', (req, res) => {
    const user = users[req.session.user?.username];
    if (!user) return res.status(401).end();
    
    // Khởi tạo nếu chưa có
    if (!user.progress.detectiveLevel) user.progress.detectiveLevel = 1;
    
    if (user.progress.detectiveLevel < 100) user.progress.detectiveLevel++;
    user.progress.score += 25; // Thắng 1 màn được 25 điểm
    
    user.history.unshift({ activity: `Thám tử tinh mắt (Cấp ${user.progress.detectiveLevel - 1})`, timestamp: Date.now() });
    updateQuestProgress(user.username, 'Thám tử');
    
    res.json({ newLevel: user.progress.detectiveLevel, message: "Chúc mừng Thám Tử đã thăng cấp!" });
});
app.post('/api/game/chess-win', (req, res) => {
    const user = users[req.session.user?.username];
    if (!user) return res.status(401).end();
    if (user.progress.chessLevel < 100) user.progress.chessLevel++;
    user.progress.score += 50;
    user.history.unshift({ activity: `Thắng Cờ Vua Cấp ${user.progress.chessLevel - 1}`, timestamp: Date.now() });
    updateQuestProgress(user.username, 'Cờ Vua');
    res.json({ newLevel: user.progress.chessLevel });
});

app.post('/api/game/caro-win', (req, res) => {
    const user = users[req.session.user?.username];
    if (!user) return res.status(401).end();
    if (user.progress.caroLevel < 100) user.progress.caroLevel++;
    user.progress.score += 40;
    user.history.unshift({ activity: `Thắng Cờ Caro Cấp ${user.progress.caroLevel - 1}`, timestamp: Date.now() });
    res.json({ newLevel: user.progress.caroLevel });
});

app.post('/api/game/build-win', (req, res) => {
    const user = users[req.session.user?.username];
    if (!user) return res.status(401).end();
    if (user.progress.buildLevel < 100) user.progress.buildLevel++;
    user.progress.score += 30;
    user.history.unshift({ activity: `Kiến trúc sư Cấp ${user.progress.buildLevel - 1}`, timestamp: Date.now() });
    updateQuestProgress(user.username, 'công trình');
    res.json({ newLevel: user.progress.buildLevel });
});

app.post('/api/game/shape-win', (req, res) => {
    const user = users[req.session.user?.username];
    if (!user) return res.status(401).end();
    if (user.progress.shapeLevel < 50) user.progress.shapeLevel++;
    user.progress.score += 20;
    res.json({ newLevel: user.progress.shapeLevel });
});

// =================================================================
// --- API ROUTES: BÀI KIỂM TRA (Tests) ---
// =================================================================

app.get('/api/test', (req, res) => {
    const { subject, grade } = req.query;
    const allQuestions = tests[subject]?.[`grade${grade}`]?.['easy'] || tests[subject]?.[`grade${grade}`]?.['medium'] || [];
    if (allQuestions.length === 0) return res.status(404).json({ message: 'Chưa có đề.' });
    const shuffled = [...allQuestions].sort(() => 0.5 - Math.random()).slice(0, 10);
    req.session.currentTestAnswers = {};
    shuffled.forEach(q => req.session.currentTestAnswers[q.id] = q.correct);
    res.json(shuffled.map(({ correct, ...rest }) => rest));
});

app.post('/api/submit-test', (req, res) => {
    const { answers } = req.body;
    const correctAnswers = req.session.currentTestAnswers;
    if (!correctAnswers) return res.status(400).json({ message: 'Lỗi phiên làm bài.' });
    let scoreCount = 0;
    Object.keys(answers).forEach(qid => { if (answers[qid] === correctAnswers[qid]) scoreCount++; });
    const user = users[req.session.user?.username];
    if (user) {
        user.progress.score += scoreCount * 10;
        user.history.unshift({ activity: `Làm bài kiểm tra: ${scoreCount}/10 điểm`, timestamp: Date.now() });
        updateQuestProgress(user.username, 'Kiểm Tra');
    }
    res.json({ score: scoreCount, message: `Bạn được ${scoreCount}/10 điểm!` });
});

// =================================================================
// --- SOCKET.IO: ĐẤU TRƯỜNG ONLINE & MONOPOLY ---
// =================================================================

io.on('connection', (socket) => {
    const username = socket.request.session.user?.username || `Khách_${socket.id.slice(0,4)}`;

    // --- PVP Chess/Caro ---
    socket.on('findMatch', (gameType) => {
        if (waitingPlayers[gameType]) {
            const opp = waitingPlayers[gameType];
            waitingPlayers[gameType] = null;
            const room = `${gameType}_${socket.id}_${opp.id}`;
            socket.join(room); opp.join(room);
            gameRooms[room] = { type: gameType, players: [socket.id, opp.id] };
            io.to(socket.id).emit('matchFound', { room, role: 'w' });
            io.to(opp.id).emit('matchFound', { room, role: 'b' });
        } else { waitingPlayers[gameType] = socket; socket.emit('waitingForOpponent'); }
    });

    socket.on('move', (data) => { socket.to(data.room).emit('opponentMove', data.move); });

    // --- Đấu Toán Online ---
    socket.on('findMathMatch', ({ grade }) => {
        if (mathWaitingPlayers[grade]) {
            const opp = mathWaitingPlayers[grade];
            delete mathWaitingPlayers[grade];
            const room = `math_${grade}_${socket.id}_${opp.id}`;
            socket.join(room); opp.join(room);
            gameRooms[room] = { type: 'math', grade, round: 0, players: { [socket.id]: { name: username, score: 0 }, [opp.id]: { name: opp.request.session.user?.username || "Đối thủ", score: 0 } } };
            io.to(room).emit('matchFound', { room, players: gameRooms[room].players });
            startMathRound(room);
        } else { mathWaitingPlayers[grade] = socket; socket.emit('statusUpdate', { message: 'Đang tìm đối thủ...' }); }
    });

    socket.on('submitAnswer', ({ room, answer }) => {
        const state = gameRooms[room];
        if (!state || state.players[socket.id].answered) return;
        state.players[socket.id].answered = true;
        if (answer == state.correctAnswer) state.players[socket.id].score += 10;
        if (Object.values(state.players).every(p => p.answered)) {
            io.to(room).emit('answerResult', { correctAnswer: state.correctAnswer });
            io.to(room).emit('roundResult', { players: state.players });
            setTimeout(() => startMathRound(room), 2000);
        }
    });

    // --- Cờ Tỷ Phú Online ---
    socket.on('joinMonopoly', () => {
        const room = 'monopoly_lobby'; socket.join(room);
        if (!monopolyGames[room]) monopolyGames[room] = new MonopolyGame(room);
        const game = monopolyGames[room];
        if (!game.players.find(p => p.username === username)) game.addPlayer(socket.id, username);
        io.to(room).emit('monopolyUpdate', { players: game.players, boardState: game.boardState, logs: game.logs, turnIndex: game.turnIndex, gameState: game.state });
    });

    socket.on('startMonopoly', () => {
        const game = monopolyGames['monopoly_lobby'];
        if (game && game.startGame()) io.to('monopoly_lobby').emit('monopolyUpdate', { players: game.players, boardState: game.boardState, logs: game.logs, turnIndex: game.turnIndex, gameState: game.state });
    });

    socket.on('rollDice', () => {
        const game = monopolyGames['monopoly_lobby'];
        if (!game || game.getCurrentPlayer().id !== socket.id) return;
        const dice = game.rollDice();
        io.to('monopoly_lobby').emit('diceRolled', dice);
        setTimeout(() => {
            const moveRes = game.movePlayer(dice.total);
            const landRes = game.handleLanding(moveRes.newPos);
            io.to('monopoly_lobby').emit('monopolyUpdate', { players: game.players, boardState: game.boardState, logs: game.logs, turnIndex: game.turnIndex, gameState: game.state });
            if (landRes.action === 'buy') socket.emit('askBuyProperty', { pos: moveRes.newPos });
            else socket.emit('enableEndTurn');
            io.to('monopoly_lobby').emit('notification', landRes.message);
        }, 1000);
    });

    socket.on('confirmBuy', ({ confirm }) => {
        const game = monopolyGames['monopoly_lobby'];
        if (confirm) game.buyProperty(game.getCurrentPlayer().position);
        io.to('monopoly_lobby').emit('monopolyUpdate', { players: game.players, boardState: game.boardState, logs: game.logs });
        socket.emit('enableEndTurn');
    });

    socket.on('endTurn', () => {
        const game = monopolyGames['monopoly_lobby'];
        if (game) { game.nextTurn(); io.to('monopoly_lobby').emit('monopolyUpdate', { turnIndex: game.turnIndex, logs: game.logs }); }
    });

    socket.on('disconnecting', () => {
        for (const room of socket.rooms) { if (room !== socket.id && gameRooms[room]) { socket.to(room).emit('opponentLeft'); delete gameRooms[room]; } }
    });
});

// Hàm hỗ trợ game Toán (Chọn ngẫu nhiên câu hỏi từ bộ dữ liệu)
function startMathRound(room) {
    const state = gameRooms[room];
    if (!state) return;
    if (state.round >= 10) { io.to(room).emit('gameOver', { players: state.players }); delete gameRooms[room]; return; }
    state.round++;
    Object.values(state.players).forEach(p => p.answered = false);
    const questionBank = maths[`grade${state.grade}`] || maths['grade1'];
    const qData = questionBank[Math.floor(Math.random() * questionBank.length)];
    state.correctAnswer = qData.correct;
    io.to(room).emit('newQuestion', { round: state.round, question: qData.q, options: qData.a });
}

server.listen(PORT, () => { console.log(`🚀 Master Server đang chạy tại cổng ${PORT}`); });