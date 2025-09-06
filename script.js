/* Web Chess — Full Rules (vanilla JS)
 * Features:
 * - Legal move generation with king safety
 * - Check, checkmate, stalemate
 * - Special moves: castling, en passant, promotion
 * - Undo/redo, move list, FEN import/export, board flip
 * - Click-to-move with highlighted legal moves
 */

const boardEl = document.getElementById('board');
const moveListEl = document.getElementById('moveList');
const turnText = document.getElementById('turnText');
const stateText = document.getElementById('stateText');
const selectedText = document.getElementById('selectedText');
const promoDialog = document.getElementById('promoDialog');

const newGameBtn = document.getElementById('newGameBtn');
const undoBtn = document.getElementById('undoBtn');
const redoBtn = document.getElementById('redoBtn');
const flipBtn = document.getElementById('flipBtn');
const copyFenBtn = document.getElementById('copyFenBtn');
const loadFenBtn = document.getElementById('loadFenBtn');
const fenInput = document.getElementById('fenInput');

// Unicode pieces
const UNICODE = {
  'P':'♙','N':'♘','B':'♗','R':'♖','Q':'♕','K':'♔',
  'p':'♟','n':'♞','b':'♝','r':'♜','q':'♛','k':'♚'
};

// Helpers
const files = ['a','b','c','d','e','f','g','h'];
function idxToSq(i){ const r = Math.floor(i/8), f = i%8; return files[f]+(8-r); }
function sqToIdx(s){ const f = files.indexOf(s[0]); const r = 8-parseInt(s[1]); return r*8+f; }
function inBounds(r,c){ return r>=0 && r<8 && c>=0 && c<8; }
function clone(obj){ return structuredClone ? structuredClone(obj) : JSON.parse(JSON.stringify(obj)); }

// Game state
let state = null;
let history = [];
let future = [];
let whiteBottom = true;

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function newGame(){
  loadFEN(START_FEN);
  history = [];
  future = [];
  refreshUI();
}

function refreshUI(){
  renderBoard();
  updateStatus();
  renderMoveList();
}

function renderBoard(){
  boardEl.innerHTML = '';
  const squares = [];
  for(let r=0;r<8;r++){
    for(let c=0;c<8;c++){
      const i = r*8+c;
      squares.push({r,c,i});
    }
  }
  // Flip visual orientation
  const order = whiteBottom ? squares : squares.slice().reverse();
  for(const {r,c,i} of order){
    const sq = document.createElement('button');
    sq.className = 'square ' + (((r+c)%2===0)?'light':'dark');
    sq.dataset.index = i;
    sq.setAttribute('data-square','');
    sq.setAttribute('aria-label', idxToSq(i));
    if(state.selected === i) sq.classList.add('is-selected');

    const piece = state.board[i];
    if(piece){
      const span = document.createElement('span');
      span.className = 'piece';
      span.textContent = UNICODE[piece];
      sq.appendChild(span);
    }

    if(state.legal && state.legal.some(m => m.to === i)){
      const isCapture = !!state.board[i];
      if(isCapture) sq.classList.add('capture');
      const dot = document.createElement('div');
      dot.className = 'is-legal';
      sq.appendChild(dot);
    }

    // highlight check
    if(isKingInCheck(state, state.toMove)){
      const kIdx = findKing(state, state.toMove);
      if(i === kIdx) sq.classList.add('in-check');
    }

    sq.addEventListener('click', onSquareClick);
    boardEl.appendChild(sq);
  }
}

function onSquareClick(e){
  const i = parseInt(e.currentTarget.dataset.index, 10);
  const piece = state.board[i];
  if(state.selected==null){
    // select if own piece
    if(piece && colorOf(piece) === state.toMove){
      state.selected = i;
      state.legal = legalMovesFrom(state, i);
      selectedText.textContent = idxToSq(i);
      renderBoard();
    }
    return;
  }
  // If clicked on own piece, switch selection
  if(piece && colorOf(piece) === state.toMove){
    state.selected = i;
    state.legal = legalMovesFrom(state, i);
    selectedText.textContent = idxToSq(i);
    renderBoard();
    return;
  }

  // Try move
  const legal = state.legal || [];
  const mv = legal.find(m => m.to === i);
  if(mv){
    makeMove(mv);
    state.selected = null;
    state.legal = null;
    selectedText.textContent = '—';
    refreshUI();
    return;
  } else {
    // deselect if clicked elsewhere
    state.selected = null;
    state.legal = null;
    selectedText.textContent = '—';
    renderBoard();
  }
}

function updateStatus(){
  turnText.textContent = state.toMove==='w' ? 'White' : 'Black';
  const {done, checkmate, stalemate} = terminalStatus(state);
  if(done){
    if(checkmate){
      stateText.textContent = `Checkmate — ${state.toMove==='w'?'Black':'White'} wins`;
    } else if(stalemate){
      stateText.textContent = 'Stalemate — Draw';
    } else {
      stateText.textContent = 'Draw';
    }
  } else if(isKingInCheck(state, state.toMove)){
    stateText.textContent = 'Check!';
  } else {
    stateText.textContent = 'In progress';
  }
}

// Pieces utilities
function colorOf(p){ return (p===p.toUpperCase()) ? 'w' : 'b'; }
function typeOf(p){ return p.toLowerCase(); }

function findKing(s, color){
  const target = (color==='w')?'K':'k';
  return s.board.findIndex(p=>p===target);
}

// Move generation (pseudo, then filtered for king safety)
const DIRS = {
  knight: [[-2,-1],[-2,1],[2,-1],[2,1],[-1,-2],[-1,2],[1,-2],[1,2]],
  king: [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]],
  bishop: [[-1,-1],[-1,1],[1,-1],[1,1]],
  rook: [[-1,0],[1,0],[0,-1],[0,1]],
  queen: [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]
};

function attacksSquare(s, attackerColor, targetIdx){
  // generate all pseudo moves of attackerColor that capture targetIdx
  for(let i=0;i<64;i++){
    const p = s.board[i];
    if(!p || colorOf(p)!==attackerColor) continue;
    const t = typeOf(p);
    const rr = Math.floor(i/8), cc = i%8;
    if(t==='p'){
      const dir = (attackerColor==='w')?-1:1;
      for(const dc of [-1,1]){
        const r = rr+dir, c = cc+dc;
        if(inBounds(r,c)){
          if(r*8+c === targetIdx) return true;
        }
      }
    } else if(t==='n'){
      for(const [dr,dc] of DIRS.knight){
        const r = rr+dr, c = cc+dc;
        if(inBounds(r,c) && r*8+c===targetIdx) return true;
      }
    } else if(t==='b' || t==='q'){
      for(const [dr,dc] of DIRS.bishop){
        let r=rr+dr, c=cc+dc;
        while(inBounds(r,c)){
          const idx=r*8+c;
          if(idx===targetIdx) return true;
          if(s.board[idx]) break;
          r+=dr; c+=dc;
        }
      }
    }
    if(t==='r' || t==='q'){
      for(const [dr,dc] of DIRS.rook){
        let r=rr+dr, c=cc+dc;
        while(inBounds(r,c)){
          const idx=r*8+c;
          if(idx===targetIdx) return true;
          if(s.board[idx]) break;
          r+=dr; c+=dc;
        }
      }
    }
    if(t==='k'){
      for(const [dr,dc] of DIRS.king){
        const r=rr+dr, c=cc+dc;
        if(inBounds(r,c) && r*8+c===targetIdx) return true;
      }
    }
  }
  return false;
}

function isKingInCheck(s, color){
  const kIdx = findKing(s, color);
  return attacksSquare(s, color==='w'?'b':'w', kIdx);
}

function pseudoMovesFrom(s, i){
  const p = s.board[i]; if(!p) return [];
  const color = colorOf(p), type = typeOf(p);
  const rr = Math.floor(i/8), cc = i%8;
  const enemy = color==='w'?'b':'w';
  const res = [];

  if(type==='p'){
    const dir = (color==='w')?-1:1;
    // single push
    let r = rr+dir, c=cc;
    if(inBounds(r,c) && !s.board[r*8+c]){
      res.push({from:i,to:r*8+c});
      // double push
      const home = (color==='w')?6:1;
      if(rr===home){
        r = rr+2*dir;
        if(inBounds(r,c) && !s.board[(rr+dir)*8+c] && !s.board[r*8+c]){
          res.push({from:i,to:r*8+c, double:true});
        }
      }
    }
    // captures
    for(const dc of [-1,1]){
      const r1=rr+dir, c1=cc+dc;
      if(inBounds(r1,c1)){
        const target = s.board[r1*8+c1];
        if(target && colorOf(target)===enemy){
          res.push({from:i,to:r1*8+c1, capture:true});
        }
      }
    }
    // en passant
    if(s.enPassant !== '-'){
      const epIdx = sqToIdx(s.enPassant);
      const r2 = rr+dir, c2 = cc+( (epIdx%8)-cc );
      if(inBounds(r2,c2) && r2*8+c2===epIdx){
        // must be adjacent file and correct rank
        if(Math.abs((epIdx%8)-cc)===1 && ((color==='w' && rr===3) || (color==='b' && rr===4))){
          res.push({from:i,to:epIdx, enPassant:true});
        }
      }
    }
  } else if(type==='n'){
    for(const [dr,dc] of DIRS.knight){
      const r=rr+dr,c=cc+dc;
      if(!inBounds(r,c)) continue;
      const tgt = s.board[r*8+c];
      if(!tgt || colorOf(tgt)===enemy){
        res.push({from:i,to:r*8+c, capture: !!tgt});
      }
    }
  } else if(type==='b' || type==='r' || type==='q'){
    const dirs = type==='b' ? DIRS.bishop : (type==='r' ? DIRS.rook : DIRS.queen);
    for(const [dr,dc] of dirs){
      let r=rr+dr, c=cc+dc;
      while(inBounds(r,c)){
        const idx=r*8+c;
        const tgt=s.board[idx];
        if(!tgt){
          res.push({from:i,to:idx});
        } else {
          if(colorOf(tgt)===enemy){
            res.push({from:i,to:idx,capture:true});
          }
          break;
        }
        r+=dr;c+=dc;
      }
    }
  } else if(type==='k'){
    for(const [dr,dc] of DIRS.king){
      const r=rr+dr,c=cc+dc;
      if(!inBounds(r,c)) continue;
      const tgt=s.board[r*8+c];
      if(!tgt || colorOf(tgt)===enemy){
        res.push({from:i,to:r*8+c,capture:!!tgt});
      }
    }
    // castling
    if(color==='w' && rr===7 && cc===4){
      if(s.castling.includes('K') && !s.board[7*8+5] && !s.board[7*8+6]){
        // squares not under attack
        if(!attacksSquare(s,'b',7*8+4) && !attacksSquare(s,'b',7*8+5) && !attacksSquare(s,'b',7*8+6)){
          res.push({from:i,to:7*8+6,castle:'K'});
        }
      }
      if(s.castling.includes('Q') && !s.board[7*8+3] && !s.board[7*8+2] && !s.board[7*8+1]){
        if(!attacksSquare(s,'b',7*8+4) && !attacksSquare(s,'b',7*8+3) && !attacksSquare(s,'b',7*8+2)){
          res.push({from:i,to:7*8+2,castle:'Q'});
        }
      }
    } else if(color==='b' && rr===0 && cc===4){
      if(s.castling.includes('k') && !s.board[0*8+5] && !s.board[0*8+6]){
        if(!attacksSquare(s,'w',0*8+4) && !attacksSquare(s,'w',0*8+5) && !attacksSquare(s,'w',0*8+6)){
          res.push({from:i,to:0*8+6,castle:'k'});
        }
      }
      if(s.castling.includes('q') && !s.board[0*8+3] && !s.board[0*8+2] && !s.board[0*8+1]){
        if(!attacksSquare(s,'w',0*8+4) && !attacksSquare(s,'w',0*8+3) && !attacksSquare(s,'w',0*8+2)){
          res.push({from:i,to:0*8+2,castle:'q'});
        }
      }
    }
  }
  // promotions mark later during makeMove
  return res;
}

function legalMovesFrom(s, i){
  const pseudo = pseudoMovesFrom(s, i);
  const legal = [];
  for(const mv of pseudo){
    const next = applyMove(clone(s), mv, {preview:true});
    if(!isKingInCheck(next, s.toMove)){
      legal.push(mv);
    }
  }
  // If pawn reaches last rank, we will ask promotion later
  return legal;
}

function allLegalMoves(s){
  const res=[];
  for(let i=0;i<64;i++){
    const p = s.board[i];
    if(!p || colorOf(p)!==s.toMove) continue;
    const ms = legalMovesFrom(s,i);
    for(const m of ms) res.push(m);
  }
  return res;
}

function terminalStatus(s){
  const moves = allLegalMoves(s);
  if(moves.length===0){
    if(isKingInCheck(s, s.toMove)){
      return {done:true, checkmate:true, stalemate:false};
    } else {
      return {done:true, checkmate:false, stalemate:true};
    }
  }
  return {done:false};
}

function makeMove(mv){
  // Save for undo
  history.push(serializeState(state));
  future = [];

  // Handle promotion UI if needed
  const piece = state.board[mv.from];
  const color = colorOf(piece);
  const toRank = Math.floor(mv.to/8);
  let promotion = null;
  if(typeOf(piece)==='p' && (toRank===0 || toRank===7)){
    // open modal
    promotion = promptPromotion(color);
  }

  state = applyMove(state, {...mv, promotion});
  addMoveToList(mv, piece, promotion);
}

function addMoveToList(mv, piece, promo){
  // Simple SAN-ish
  let san='';
  const p = typeOf(piece);
  const from = idxToSq(mv.from), to = idxToSq(mv.to);
  if(mv.castle==='K' || mv.castle==='k') san = 'O-O';
  else if(mv.castle==='Q' || mv.castle==='q') san = 'O-O-O';
  else {
    const letter = (p==='p')?'':typeToLetter(p).toUpperCase();
    const captureMark = mv.capture || mv.enPassant ? 'x' : '';
    san = `${letter}${captureMark}${to}`;
    if(p==='p' && captureMark && from[0]!==to[0]){ san = `${from[0]}x${to}`; }
    if(p==='p' && (to.endsWith('8') || to.endsWith('1')) && promo){
      san += `=${promo.toUpperCase()}`;
    }
    // check symbol
    const s2 = clone(state);
    const after = applyMove(s2, mv, {preview:true});
    const t = terminalStatus(after);
    if(t.done && t.checkmate) san += '#';
    else if(isKingInCheck(after, after.toMove)) san += '+';
  }
  // push to ol as pair per move number
  if(state.toMove==='b'){ // we just played white
    const li = document.createElement('li');
    li.textContent = san;
    moveListEl.appendChild(li);
  } else {
    // append to last li
    const last = moveListEl.lastElementChild;
    if(last) last.textContent = last.textContent + '   ' + san;
    else {
      const li = document.createElement('li');
      li.textContent = '... ' + san;
      moveListEl.appendChild(li);
    }
  }
  moveListEl.scrollTop = moveListEl.scrollHeight;
}

function typeToLetter(t){
  return ({'p':'','n':'N','b':'B','r':'R','q':'Q','k':'K'})[t];
}

function promptPromotion(color){
  return new Promise(resolve=>{
    const clicker = (ev)=>{ promoDialog.close(ev.target.value); };
    const buttons = promoDialog.querySelectorAll('button');
    buttons.forEach(b=>b.addEventListener('click', clicker, {once:true}));
    promoDialog.addEventListener('close', ()=>{
      const v = promoDialog.returnValue || 'q';
      resolve(v);
    }, {once:true});
    promoDialog.showModal();
  });
}

// Apply move (mutates and returns state)
function applyMove(s, mv, opts={preview:false}){
  s = clone(s);
  const piece = s.board[mv.from];
  const color = colorOf(piece);
  const enemy = color==='w'?'b':'w';
  let enPassantTarget = '-';
  let castling = s.castling;

  // Reset halfmove clock on pawn move or capture
  if(typeOf(piece)==='p' || mv.capture || mv.enPassant) s.halfmove = 0;
  else s.halfmove++;

  // Move piece
  s.board[mv.to] = piece;
  s.board[mv.from] = null;

  // Handle en passant capture
  if(mv.enPassant){
    const dir = (color==='w')?1:-1;
    const capIdx = mv.to + dir*8;
    s.board[capIdx] = null;
  }

  // Handle double pawn push -> set en passant square
  if(mv.double){
    const dir = (color==='w')?-1:1;
    enPassantTarget = idxToSq(mv.from + dir*8);
  }

  // Handle castling rook move and update castling rights
  if(mv.castle){
    if(mv.castle==='K'){ // white king side
      s.board[7*8+5] = 'R';
      s.board[7*8+7] = null;
    } else if(mv.castle==='Q'){
      s.board[7*8+3] = 'R';
      s.board[7*8+0] = null;
    } else if(mv.castle==='k'){
      s.board[0*8+5] = 'r';
      s.board[0*8+7] = null;
    } else if(mv.castle==='q'){
      s.board[0*8+3] = 'r';
      s.board[0*8+0] = null;
    }
  }

  // Update castling rights if king/rook moved or rooks captured
  function stripCastling(ch){
    castling = castling.replace(ch, '');
    if(castling==='') castling='-';
  }
  if(piece==='K'){ stripCastling('K'); stripCastling('Q'); }
  if(piece==='k'){ stripCastling('k'); stripCastling('q'); }
  if(mv.from===7*8+0 || mv.to===7*8+0) stripCastling('Q');
  if(mv.from===7*8+7 || mv.to===7*8+7) stripCastling('K');
  if(mv.from===0*8+0 || mv.to===0*8+0) stripCastling('q');
  if(mv.from===0*8+7 || mv.to===0*8+7) stripCastling('k');

  // If a rook got captured on its original square, remove rights
  if(mv.to===7*8+0 && s.board[mv.to] && s.board[mv.to].toUpperCase()==='R') stripCastling('Q');
  if(mv.to===7*8+7 && s.board[mv.to] && s.board[mv.to].toUpperCase()==='R') stripCastling('K');
  if(mv.to===0*8+0 && s.board[mv.to] && s.board[mv.to].toLowerCase()==='r') stripCastling('q');
  if(mv.to===0*8+7 && s.board[mv.to] && s.board[mv.to].toLowerCase()==='r') stripCastling('k');

  // Promotion
  if(typeOf(piece)==='p'){
    const rank = Math.floor(mv.to/8);
    if(rank===0 || rank===7){
      const promo = mv.promotion || (opts.preview ? 'q' : 'q');
      const promPiece = (color==='w') ? promo.toUpperCase() : promo.toLowerCase();
      s.board[mv.to] = promPiece;
    }
  }

  s.toMove = enemy;
  s.enPassant = enPassantTarget;
  s.castling = castling;
  if(s.toMove==='w') s.fullmove++;

  return s;
}

// Undo/Redo serialization
function serializeState(s){
  return JSON.stringify(s);
}
function deserializeState(str){
  return JSON.parse(str);
}

function undo(){
  if(history.length===0) return;
  future.push(serializeState(state));
  state = deserializeState(history.pop());
  refreshUI();
}
function redo(){
  if(future.length===0) return;
  history.push(serializeState(state));
  state = deserializeState(future.pop());
  refreshUI();
}

// FEN
function loadFEN(fen){
  // fen: position active castling enPassant halfmove fullmove
  const parts = fen.trim().split(/\s+/);
  const [pos, active, castling, enp, halfmove, fullmove] = parts;
  const board = new Array(64).fill(null);
  const rows = pos.split('/');
  for(let r=0;r<8;r++){
    let c=0;
    for(const ch of rows[r]){
      if(/\d/.test(ch)){
        c += parseInt(ch,10);
      } else {
        board[r*8+c] = ch;
        c++;
      }
    }
  }
  state = {
    board,
    toMove: active,
    castling: castling==='-'?'-':castling,
    enPassant: enp || '-',
    halfmove: parseInt(halfmove||'0',10),
    fullmove: parseInt(fullmove||'1',10),
    selected: null,
    legal: null
  };
  refreshUI();
}

function exportFEN(s){
  let pos='';
  for(let r=0;r<8;r++){
    let empty=0;
    for(let c=0;c<8;c++){
      const p = s.board[r*8+c];
      if(!p) empty++;
      else {
        if(empty>0){ pos+=empty; empty=0; }
        pos+=p;
      }
    }
    if(empty>0) pos+=empty;
    if(r<7) pos+='/';
  }
  const fen = [
    pos,
    s.toMove,
    s.castling || '-',
    s.enPassant || '-',
    s.halfmove || 0,
    s.fullmove || 1
  ].join(' ');
  return fen;
}

// UI helpers
function renderMoveList(){
  // left as accumulated; could rebuild from history if desired
}

function flipBoard(){
  whiteBottom = !whiteBottom;
  renderBoard();
}

// Buttons
newGameBtn.addEventListener('click', newGame);
undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);
flipBtn.addEventListener('click', flipBoard);
copyFenBtn.addEventListener('click', async ()=>{
  const fen = exportFEN(state);
  try{
    await navigator.clipboard.writeText(fen);
    copyFenBtn.textContent = "FEN Copied!";
    setTimeout(()=>copyFenBtn.textContent='Copy FEN',1000);
  }catch(e){ alert(fen); }
});
loadFenBtn.addEventListener('click', ()=>{
  const fen = fenInput.value.trim();
  if(!fen){ alert('Paste a FEN first.'); return; }
  try{ loadFEN(fen); } catch(e){ alert('Invalid FEN'); }
});

// Init
loadFEN(START_FEN);
