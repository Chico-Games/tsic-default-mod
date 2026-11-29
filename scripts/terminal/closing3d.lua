local term = tsic.terminal
local gui = term.gui
local keys = term.keys
local gfx = term.gfx

local SCREEN_W, SCREEN_H = gfx.size()
local VIEW_H = SCREEN_H - 30
local MID = VIEW_H / 2
local STRIP = 2
local FOV = 0.66
local TICK_MS = 33
local DT = TICK_MS / 1000

local FLOORS = {
  {
    name = 'SHOWROOM',
    map = {
      'BBBBBBBBBBBBBBBB',
      'BS....#....#..KB',
      'B.....#....#...B',
      'B..#..#..#.....B',
      'B..#.....#..#..B',
      'B..#..T..#..#..B',
      'B.....#.....#..B',
      'B.A...#..M.....B',
      'B..#######..#..B',
      'B...........#.HB',
      'B....M......#..E',
      'BBBBBBBBBBBBBBBB',
    },
  },
  {
    name = 'WAREHOUSE',
    map = {
      'BBBBBBBBBBBBBBBBBB',
      'BS..#....T....#.KB',
      'B...#..####...#..B',
      'B...#.....#......B',
      'B.A.......#..###.B',
      'B..####...#....#.B',
      'B.....#..M.....#.B',
      'B.T...#......T.#.B',
      'B.....####..####.B',
      'B..M.........H...B',
      'B.....#..A.......E',
      'BBBBBBBBBBBBBBBBBB',
    },
  },
  {
    name = 'STAFF ONLY',
    map = {
      'BBBBBBBBBBBBBBBBBBBB',
      'BS....B.....M.....KB',
      'B.....B..BBBBBB....B',
      'B..M..B.......B..T.B',
      'B.....BBBB.A..B....B',
      'B..............BB.BB',
      'BBBB.BBBB..T.......B',
      'B.......B....BBBB..B',
      'B.H.T...B..M.B..A..B',
      'B.......B....B.....B',
      'B..M.........B..T..E',
      'BBBBBBBBBBBBBBBBBBBB',
    },
  },
}

local function brick_rows()
  local rows = {}
  for y = 0, 15 do
    local row = {}
    for x = 0, 15 do
      local course = y // 4
      local shift = (course % 2) * 4
      local c = ((x * 7 + course * 13) % 5 == 0) and 'd' or 'r'
      if y % 4 == 3 or (x + shift) % 8 == 7 then c = 'm' end
      row[#row + 1] = c
    end
    rows[#rows + 1] = table.concat(row)
  end
  return rows
end

local function shelf_rows()
  local boxes = { 'y', 'b', 'c', 'y', 'c', 'b', 'y', 'b' }
  local rows = {}
  for y = 0, 15 do
    local row = {}
    for x = 0, 15 do
      local c
      if y % 8 == 0 or y % 8 == 7 then
        c = 'w'
      elseif x == 0 or x == 15 then
        c = 'p'
      else
        local box = boxes[((x - 1) // 4 + (y // 8) * 3) % #boxes + 1]
        c = ((x - 1) % 4 == 3 or y % 8 == 1) and 'k' or box
      end
      row[#row + 1] = c
    end
    rows[#rows + 1] = table.concat(row)
  end
  return rows
end

local function lift_rows(light)
  local rows = {}
  for y = 0, 15 do
    local row = {}
    for x = 0, 15 do
      local c = 'g'
      if x == 0 or x == 15 or y == 0 then c = 'f' end
      if x == 7 or x == 8 then c = 's' end
      if y == 2 and x >= 6 and x <= 9 then c = light end
      if (x == 3 or x == 12) and y > 3 and y % 3 == 0 then c = 'h' end
      row[#row + 1] = c
    end
    rows[#rows + 1] = table.concat(row)
  end
  return rows
end

gfx.define('brick', brick_rows(), { r = 0x9a3b2e, d = 0x7d2f26, m = 0x3a3432 })
gfx.define('shelf', shelf_rows(), { w = 0xb98a4e, p = 0x7a5a30, k = 0x1c1a18, y = 0xe2b93b, b = 0x2f6fb5, c = 0xd8d2c0 })
gfx.define('lift_locked', lift_rows('R'), { g = 0x8d949c, f = 0x4b5057, s = 0x23262a, h = 0xb7bdc4, R = 0xff2a2a })
gfx.define('lift_open', lift_rows('G'), { g = 0x8d949c, f = 0x4b5057, s = 0x23262a, h = 0xb7bdc4, G = 0x39ff5a })

local STAFF = {
  '....hhhh....', '...hhhhhh...', '...ssssss...', '...sesses...', '...ssssss...', '....ssss....',
  '..yyyyyyyy..', '.yyyyyyyyyy.', '.yyyynnyyyy.', 'syyyyyyyyyys', 'syyyyyyyyyys', 's.yyyyyyyy.s',
  '..yyyyyyyy..', '..bbbbbbbb..', '..bbbbbbbb..', '..bbb..bbb..', '..bbb..bbb..', '..bbb..bbb..',
  '..bbb..bbb..', '.kkkk..kkkk.',
}
local STAFF_COLOURS = { h = 0x2a1c12, s = 0xd9a078, e = 0xff1e1e, y = 0xf2c81e, n = 0xffffff, b = 0x1f4f9c, k = 0x15151a }
local STUN_COLOURS = { h = 0xbfefff, s = 0xbfefff, e = 0xffffff, y = 0x7fd8ff, n = 0xffffff, b = 0x4fb8ff, k = 0x4fb8ff }
gfx.define('staff', STAFF, STAFF_COLOURS)
gfx.define('staff_stun', STAFF, STUN_COLOURS)

local MANNEQUIN = {
  '....wwww....', '...wwwwww...', '...wwwwwg...', '...wwwwwg...', '....wwwg....', '.....wg.....',
  '..wwwwwwww..', '.wwwwwwwwwg.', '.wwwwwwwwwg.', 'wwwwwwwwwwgg', 'ww.wwwwwg.wg', 'ww.wwwwwg.wg',
  'ww.wwwwwg.wg', '...wwwwwg...', '...www.wwg..', '...www.wwg..', '...www.wwg..', '...www.wwg..',
  '...www.wwg..', '..dddddddd..',
}
gfx.define('mannequin', MANNEQUIN, { w = 0xe8e2d6, g = 0xa39d92, d = 0x3c3a38 })
gfx.define('mannequin_stun', MANNEQUIN, { w = 0xbfefff, g = 0x4fb8ff, d = 0x4fb8ff })

gfx.define('keycard', {
  '........', '.bbbbbb.', '.bwwwwb.', '.bbbbbb.', '.byyybb.', '.bbbbbb.', '........', '........',
}, { b = 0x2a55d8, w = 0xffffff, y = 0xf2c81e })
gfx.define('battery', {
  '...gg...', '..yyyy..', '..yzzy..', '..yzyy..', '..yyzy..', '..yzzy..', '..kkkk..', '..kkkk..',
}, { g = 0xb7bdc4, y = 0xf2c81e, z = 0x15151a, k = 0x2a2a30 })
gfx.define('soda', {
  '..gggg..', '..rrrr..', '..rwwr..', '..rrrr..', '..rwwr..', '..rrrr..', '..rrrr..', '..gggg..',
}, { g = 0xb7bdc4, r = 0xd8262c, w = 0xffffff })
gfx.define('taser', {
  '......kk........', '......kk........', '.....yyyy.......', '.....ykky.......', '.....yyyy.......',
  '....yyyyyy......', '....ykkkky......', '....yyyyyy......', '....yyyyyyyy....', '....kkkkkkkkk...',
  '....kkkkkkkkkk..', '....kkkkk.kkkk..', '....kkkkk..kkk..', '....kkkkk..kkk..',
}, { y = 0xf2c81e, k = 0x1c1c22 })
gfx.define('zap', {
  'z..w..z.', '.z.w.z..', '..zwz...', 'wwwwwww.', '..zwz...', '.z.w.z..', 'z..w..z.', '........',
}, { z = 0x4fd8ff, w = 0xffffff })

local LOOK = {
  T = { sprite = 'staff', stun = 'staff_stun', height = 0.92, aspect = 0.6 },
  M = { sprite = 'mannequin', stun = 'mannequin_stun', height = 0.95, aspect = 0.6 },
  K = { sprite = 'keycard', height = 0.3, aspect = 1 },
  A = { sprite = 'battery', height = 0.32, aspect = 1 },
  H = { sprite = 'soda', height = 0.32, aspect = 1 },
}

local state = {}
local held = {}
local last_clock = term.clock()

local function tile(x, y)
  local row = state.grid[math.floor(y) + 1]
  if row == nil then return 'B' end
  local c = row[math.floor(x) + 1]
  return c or 'B'
end

local function solid(x, y)
  local c = tile(x, y)
  return c == '#' or c == 'B' or c == 'E'
end

local function load_floor(index)
  local floor = FLOORS[index]
  state.floor = index
  state.grid = {}
  state.things = {}
  state.has_key = false
  state.message = floor.name .. ' - find the keycard, then the lift'
  state.message_for = 4
  for y, line in ipairs(floor.map) do
    local row = {}
    for x = 1, #line do
      local c = line:sub(x, x)
      if c == 'S' then
        state.px, state.py, state.pa = x - 0.5, y - 0.5, 0
        c = '.'
      elseif c == 'M' or c == 'T' then
        state.things[#state.things + 1] = { kind = c, x = x - 0.5, y = y - 0.5, hp = c == 'M' and 3 or 2, stun = 0, cool = 0 }
        c = '.'
      elseif c == 'K' or c == 'A' or c == 'H' then
        state.things[#state.things + 1] = { kind = c, x = x - 0.5, y = y - 0.5, item = true }
        c = '.'
      end
      row[x] = c
    end
    state.grid[y] = row
  end
end

local function new_game()
  state.hp, state.ammo, state.dead, state.won = 100, 12, false, false
  state.flash, state.hurt, state.kills = 0, 0, 0
  load_floor(1)
end

local function say(text)
  state.message, state.message_for = text, 3
end

local function line_of_sight(ax, ay, bx, by)
  local dx, dy = bx - ax, by - ay
  local dist = math.sqrt(dx * dx + dy * dy)
  local steps = math.max(1, math.floor(dist * 5))
  for i = 1, steps - 1 do
    local t = i / steps
    if solid(ax + dx * t, ay + dy * t) then return false end
  end
  return true
end

local function try_move(thing, nx, ny, radius)
  if not solid(nx + (nx > thing.x and radius or -radius), thing.y) then thing.x = nx end
  if not solid(thing.x, ny + (ny > thing.y and radius or -radius)) then thing.y = ny end
end

local function move_player(forward, strafe)
  local ca, sa = math.cos(state.pa), math.sin(state.pa)
  local me = { x = state.px, y = state.py }
  try_move(me, state.px + ca * forward - sa * strafe, state.py + sa * forward + ca * strafe, 0.3)
  state.px, state.py = me.x, me.y
end

local function angle_to(thing)
  local a = math.atan(thing.y - state.py, thing.x - state.px) - state.pa
  while a > math.pi do a = a - 2 * math.pi end
  while a < -math.pi do a = a + 2 * math.pi end
  return a
end

local function fire()
  if state.ammo <= 0 then
    say('TASER EMPTY')
    return
  end
  state.ammo = state.ammo - 1
  state.flash = 0.12
  local best, best_dist
  for _, thing in ipairs(state.things) do
    if not thing.item and thing.hp > 0 then
      local dx, dy = thing.x - state.px, thing.y - state.py
      local dist = math.sqrt(dx * dx + dy * dy)
      if math.abs(angle_to(thing)) < math.atan(0.4, dist) and (best_dist == nil or dist < best_dist)
        and line_of_sight(state.px, state.py, thing.x, thing.y) then
        best, best_dist = thing, dist
      end
    end
  end
  if best == nil then return end
  best.hp = best.hp - 1
  best.stun = 1.2
  if best.hp <= 0 then
    state.kills = state.kills + 1
    say(best.kind == 'M' and 'MANNEQUIN DOWN' or 'STAFF MEMBER DOWN')
  end
end

local function next_floor()
  if state.floor >= #FLOORS then
    state.won = true
    return
  end
  load_floor(state.floor + 1)
end

local function update()
  if state.dead or state.won then return end
  state.flash = math.max(0, state.flash - DT)
  state.hurt = math.max(0, state.hurt - DT)
  state.message_for = state.message_for - DT
  for i = #state.things, 1, -1 do
    local thing = state.things[i]
    local dx, dy = state.px - thing.x, state.py - thing.y
    local dist = math.sqrt(dx * dx + dy * dy)
    if thing.item then
      if dist < 0.6 then
        if thing.kind == 'K' then
          state.has_key = true
          say('KEYCARD - get to the lift')
        elseif thing.kind == 'A' then
          state.ammo = state.ammo + 8
          say('TASER BATTERY +8')
        else
          state.hp = math.min(100, state.hp + 30)
          say('SODA +30')
        end
        table.remove(state.things, i)
      end
    elseif thing.hp <= 0 then
      table.remove(state.things, i)
    else
      thing.stun = math.max(0, thing.stun - DT)
      thing.cool = math.max(0, thing.cool - DT)
      local sees = dist < 12 and line_of_sight(thing.x, thing.y, state.px, state.py)
      -- A mannequin only moves while you are not looking at it.
      local watched = thing.kind == 'M' and sees and math.abs(angle_to(thing)) < FOV * 0.85
      if thing.stun <= 0 and sees and not watched and dist > 0.7 then
        local speed = (thing.kind == 'M' and 2.6 or 1.5) * DT
        try_move(thing, thing.x + dx / dist * speed, thing.y + dy / dist * speed, 0.25)
      end
      if dist < 0.85 and thing.stun <= 0 and thing.cool <= 0 and not watched then
        state.hp = state.hp - (thing.kind == 'M' and 15 or 8)
        state.hurt = 0.25
        thing.cool = 0.8
        if state.hp <= 0 then
          state.hp, state.dead = 0, true
        end
      end
    end
  end
  -- The lift is a wall tile: reach it with the keycard.
  local ca, sa = math.cos(state.pa), math.sin(state.pa)
  if tile(state.px + ca * 0.6, state.py + sa * 0.6) == 'E' then
    if state.has_key then
      next_floor()
    elseif state.message_for <= 0 then
      say('THE LIFT NEEDS A KEYCARD')
    end
  end
end

local function cast(angle)
  local rx, ry = math.cos(angle), math.sin(angle)
  local mx, my = math.floor(state.px), math.floor(state.py)
  local ddx = rx == 0 and 1e30 or math.abs(1 / rx)
  local ddy = ry == 0 and 1e30 or math.abs(1 / ry)
  local sx, sy, sdx, sdy
  if rx < 0 then sx, sdx = -1, (state.px - mx) * ddx else sx, sdx = 1, (mx + 1 - state.px) * ddx end
  if ry < 0 then sy, sdy = -1, (state.py - my) * ddy else sy, sdy = 1, (my + 1 - state.py) * ddy end
  local side = 0
  for _ = 1, 64 do
    if sdx < sdy then
      sdx, mx, side = sdx + ddx, mx + sx, 0
    else
      sdy, my, side = sdy + ddy, my + sy, 1
    end
    local c = tile(mx + 0.5, my + 0.5)
    if c == '#' or c == 'B' or c == 'E' then
      local dist = side == 0 and (sdx - ddx) or (sdy - ddy)
      local along = side == 0 and (state.py + ry * dist) or (state.px + rx * dist)
      return dist, side, c, along - math.floor(along)
    end
  end
  return 64, 0, 'B', 0
end

local function light(dist, side)
  return math.max(0.16, math.min(1, 1.25 - dist * 0.11)) * (side == 1 and 0.72 or 1)
end

local hud_title, hud_meta

local function render()
  gfx.gradient(0, MID, 0x15161c, 0x3b3d47)
  gfx.gradient(MID, VIEW_H, 0x4a3f33, 0x8d7a60)

  local depth = {}
  local strips = SCREEN_W // STRIP
  for i = 0, strips - 1 do
    local camera = (2 * (i + 0.5) / strips - 1) * FOV
    local angle = state.pa + math.atan(camera)
    local dist, side, kind, u = cast(angle)
    dist = math.max(0.05, dist * math.cos(angle - state.pa))
    depth[i] = dist
    local height = VIEW_H / dist
    local texture = 'brick'
    if kind == '#' then texture = 'shelf' end
    if kind == 'E' then texture = state.has_key and 'lift_open' or 'lift_locked' end
    gfx.column(i * STRIP, STRIP, MID - height / 2, MID + height / 2, texture, u, light(dist, side))
  end

  local ca, sa = math.cos(state.pa), math.sin(state.pa)
  local order = {}
  for _, thing in ipairs(state.things) do
    local dx, dy = thing.x - state.px, thing.y - state.py
    local forward = dx * ca + dy * sa
    if forward > 0.2 then
      order[#order + 1] = { thing = thing, forward = forward, side = -dx * sa + dy * ca }
    end
  end
  table.sort(order, function(a, b) return a.forward > b.forward end)
  for _, entry in ipairs(order) do
    local look = LOOK[entry.thing.kind]
    local name = (entry.thing.stun and entry.thing.stun > 0) and look.stun or look.sprite
    local wall = VIEW_H / entry.forward
    local height = wall * look.height
    local width = height * look.aspect
    local bottom = MID + wall / 2
    local centre = (SCREEN_W / 2) * (1 + (entry.side / entry.forward) / FOV)
    local first = math.max(0, math.floor((centre - width / 2) / STRIP))
    local last = math.min(strips - 1, math.floor((centre + width / 2) / STRIP))
    local shade = light(entry.forward, 0)
    for i = first, last do
      if entry.forward < depth[i] then
        local u = ((i + 0.5) * STRIP - (centre - width / 2)) / width
        if u >= 0 and u < 1 then
          gfx.column(i * STRIP, STRIP, bottom - height, bottom, name, u, shade)
        end
      end
    end
  end

  local cx = SCREEN_W // 2
  gfx.rect(cx - 3, MID, 7, 1, 0xffffff)
  gfx.rect(cx, MID - 3, 1, 7, 0xffffff)

  local bob = math.floor(math.sin(state.bob or 0) * 3)
  local gun_x, gun_y = cx - 30, VIEW_H - 50 + math.abs(bob)
  if state.flash > 0 then
    gfx.blit('zap', cx - 22, gun_y - 26, 4, 1)
    gun_y = gun_y + 4
  end
  gfx.blit('taser', gun_x + bob, gun_y, 4, 1)

  if state.hurt > 0 then
    gfx.rect(0, 0, SCREEN_W, 4, 0xd01818)
    gfx.rect(0, VIEW_H - 4, SCREEN_W, 4, 0xd01818)
    gfx.rect(0, 0, 4, VIEW_H, 0xd01818)
    gfx.rect(SCREEN_W - 4, 0, 4, VIEW_H, 0xd01818)
  end

  gfx.rect(0, VIEW_H, SCREEN_W, SCREEN_H - VIEW_H, 0x2b2d33)
  gfx.rect(0, VIEW_H, SCREEN_W, 2, 0x6a6e78)
  gfx.rect(10, VIEW_H + 10, 104, 12, 0x15161a)
  gfx.rect(12, VIEW_H + 12, state.hp, 8, state.hp > 30 and 0x39c24a or 0xd01818)
  for i = 1, math.min(24, state.ammo) do
    gfx.rect(124 + (i - 1) * 6, VIEW_H + 10, 4, 12, 0xf2c81e)
  end
  if state.has_key then gfx.blit('keycard', SCREEN_W - 30, VIEW_H + 4, 3, 1) end
  gfx.present()

  local title = string.format('HP %d   TASER %d   KEY %s   FLOOR %d/%d   DOWN %d',
    state.hp, state.ammo, state.has_key and 'YES' or '-', state.floor, #FLOORS, state.kills)
  local meta = 'WS move  AD turn  QE strafe  SHIFT run  SPACE fire  X quit'
  if state.dead then
    meta = 'THE STORE CLOSED ON YOU.   R to try again   X to quit'
  elseif state.won then
    meta = 'YOU MADE IT OUT. FOR NOW.   R to play again   X to quit'
  elseif state.message_for > 0 then
    meta = state.message
  end
  if title ~= hud_title or meta ~= hud_meta then
    hud_title, hud_meta = title, meta
    gui.set({ gui = 'canvas', title = 'CLOSING TIME 3D', readerTitle = title, readerMeta = meta })
  end
end

local function pressed(name)
  local now = keys.down(name) == true
  local was = held[name]
  held[name] = now
  return now and not was
end

local function down(a, b)
  return keys.down(a) == true or keys.down(b) == true
end

local function input()
  if pressed('x') then
    keys.capture(false)
    term.exit()
    return false
  end
  local again = pressed('r')
  local shoot = pressed('f')
  shoot = pressed('space') or shoot
  if state.dead or state.won then
    if again then new_game() end
    return true
  end
  local forward, strafe = 0, 0
  if down('w', 'up') then forward = forward + 2.8 end
  if down('s', 'down') then forward = forward - 2.2 end
  if keys.down('e') == true then strafe = strafe + 2.2 end
  if keys.down('q') == true then strafe = strafe - 2.2 end
  if down('a', 'left') then state.pa = state.pa - 2.4 * DT end
  if down('d', 'right') then state.pa = state.pa + 2.4 * DT end
  local run = keys.down('shift') == true and 1.6 or 1
  if forward ~= 0 or strafe ~= 0 then
    move_player(forward * run * DT, strafe * run * DT)
    state.bob = (state.bob or 0) + 9 * run * DT
  end
  if shoot then fire() end
  return true
end

new_game()
render()
keys.capture(true)
term.every(TICK_MS, function()
  local now = term.clock()
  DT = math.min(0.1, math.max(0.001, now - last_clock))
  last_clock = now
  if not input() then return end
  update()
  render()
end)
