local term = tsic.terminal
local keys = term.keys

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

local MOVE_EVERY = 0.12
local STAFF_EVERY = 0.4
local MANNEQUIN_EVERY = 0.2
local TASER_RANGE = 7
local STEPS = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }

local state = {}
local held = {}
local last_clock = term.clock()

local function say(text)
  state.message = text
  state.message_for = 3
end

local function load_floor(index)
  local floor = FLOORS[index]
  state.floor = index
  state.grid = {}
  state.things = {}
  state.has_key = false
  state.zap = {}
  state.zap_for = 0
  for y, row in ipairs(floor.map) do
    state.grid[y] = {}
    for x = 1, #row do
      local c = row:sub(x, x)
      local cell = '.'
      if c == 'B' or c == '#' then cell = '#' end
      if c == 'E' then cell = '>' end
      state.grid[y][x] = cell
      if c == 'S' then state.px, state.py = x, y end
      if c == 'T' then state.things[#state.things + 1] = { kind = 'T', x = x, y = y, hp = 2, stun = 0, wait = 0 } end
      if c == 'M' then state.things[#state.things + 1] = { kind = 'M', x = x, y = y, hp = 3, stun = 0, wait = 0 } end
      if c == 'K' then state.things[#state.things + 1] = { kind = 'k', x = x, y = y } end
      if c == 'A' then state.things[#state.things + 1] = { kind = 'a', x = x, y = y } end
      if c == 'H' then state.things[#state.things + 1] = { kind = '+', x = x, y = y } end
    end
  end
  state.fx, state.fy = 1, 0
  say(floor.name .. ' - find the keycard (k), then the lift (>)')
end

local function new_game()
  state = { hp = 100, ammo = 12, down = 0, dead = false, won = false, move_wait = 0, hurt = 0 }
  load_floor(1)
end

local function open(x, y)
  local row = state.grid[y]
  return row ~= nil and row[x] ~= nil and row[x] ~= '#'
end

local function enemy_at(x, y)
  for _, thing in ipairs(state.things) do
    if (thing.kind == 'T' or thing.kind == 'M') and thing.x == x and thing.y == y then return thing end
  end
  return nil
end

local function sees(x0, y0, x1, y1)
  local steps = math.max(math.abs(x1 - x0), math.abs(y1 - y0)) * 2
  for i = 1, steps - 1 do
    local x = math.floor(x0 + (x1 - x0) * i / steps + 0.5)
    local y = math.floor(y0 + (y1 - y0) * i / steps + 0.5)
    if not open(x, y) then return false end
  end
  return true
end

local function watched(thing)
  local dx, dy = thing.x - state.px, thing.y - state.py
  if dx * state.fx + dy * state.fy <= 0 then return false end
  return sees(state.px, state.py, thing.x, thing.y)
end

local function distances()
  local dist = {}
  local queue = { { state.px, state.py } }
  dist[state.py * 64 + state.px] = 0
  local head = 1
  while queue[head] do
    local x, y = queue[head][1], queue[head][2]
    head = head + 1
    local d = dist[y * 64 + x]
    for _, step in ipairs(STEPS) do
      local nx, ny = x + step[1], y + step[2]
      if open(nx, ny) and dist[ny * 64 + nx] == nil then
        dist[ny * 64 + nx] = d + 1
        queue[#queue + 1] = { nx, ny }
      end
    end
  end
  return dist
end

local function hurt(amount, text)
  state.hp = math.max(0, state.hp - amount)
  state.hurt = 0.25
  say(text)
  if state.hp <= 0 then
    state.dead = true
    say('The store keeps you. R to try again, X to quit.')
  end
end

local function step_enemy(thing, dist)
  local here = dist[thing.y * 64 + thing.x]
  if here == nil or here > 12 then return end
  if here <= 1 then
    if thing.kind == 'T' then
      hurt(8, 'A staff member grabs you.')
    else
      hurt(15, 'The mannequin was closer than you thought.')
    end
    return
  end
  local best, bx, by = here, nil, nil
  for _, step in ipairs(STEPS) do
    local nx, ny = thing.x + step[1], thing.y + step[2]
    local d = dist[ny * 64 + nx]
    if d ~= nil and d < best and enemy_at(nx, ny) == nil then best, bx, by = d, nx, ny end
  end
  if bx then thing.x, thing.y = bx, by end
end

local function pick_up()
  for index = #state.things, 1, -1 do
    local thing = state.things[index]
    if thing.x == state.px and thing.y == state.py then
      if thing.kind == 'k' then
        state.has_key = true
        say('Keycard. The lift will open.')
        table.remove(state.things, index)
      elseif thing.kind == 'a' then
        state.ammo = state.ammo + 6
        say('Taser cartridges.')
        table.remove(state.things, index)
      elseif thing.kind == '+' then
        state.hp = math.min(100, state.hp + 35)
        say('Meatballs. You feel better.')
        table.remove(state.things, index)
      end
    end
  end
end

local function try_move(dx, dy)
  state.fx, state.fy = dx, dy
  local nx, ny = state.px + dx, state.py + dy
  if not open(nx, ny) or enemy_at(nx, ny) then return end
  if state.grid[ny][nx] == '>' then
    if not state.has_key then
      say('The lift wants a keycard.')
      return
    end
    if state.floor == #FLOORS then
      state.won = true
      say('You are out. It is daylight. R to play again, X to quit.')
      return
    end
    load_floor(state.floor + 1)
    return
  end
  state.px, state.py = nx, ny
  pick_up()
end

local function fire()
  if state.ammo <= 0 then
    say('Click. Empty.')
    return
  end
  state.ammo = state.ammo - 1
  state.zap = {}
  state.zap_for = 0.12
  local x, y = state.px, state.py
  for _ = 1, TASER_RANGE do
    x, y = x + state.fx, y + state.fy
    if not open(x, y) then return end
    local thing = enemy_at(x, y)
    if thing then
      thing.hp = thing.hp - 1
      thing.stun = 1.5
      if thing.hp <= 0 then
        for index, other in ipairs(state.things) do
          if other == thing then
            table.remove(state.things, index)
            break
          end
        end
        state.down = state.down + 1
        say(thing.kind == 'T' and 'Staff member down.' or 'The mannequin falls over.')
      end
      return
    end
    state.zap[y * 64 + x] = true
  end
end

local function render()
  local rows = { 'CLOSING TIME', '' }
  local marks = {}
  for _, thing in ipairs(state.things) do marks[thing.y * 64 + thing.x] = thing.kind end
  for y, row in ipairs(state.grid) do
    local out = {}
    for x, cell in ipairs(row) do
      local c = marks[y * 64 + x] or cell
      if state.zap_for > 0 and state.zap[y * 64 + x] then c = '*' end
      if x == state.px and y == state.py then c = state.hurt > 0 and '!' or '@' end
      out[#out + 1] = c .. ' '
    end
    rows[#rows + 1] = '  ' .. table.concat(out)
  end
  rows[#rows + 1] = ''
  rows[#rows + 1] = string.format('HP %d   TASER %d   KEY %s   FLOOR %d/%d   DOWN %d',
    state.hp, state.ammo, state.has_key and 'YES' or '-', state.floor, #FLOORS, state.down)
  rows[#rows + 1] = (state.message_for > 0 or state.dead or state.won) and state.message or 'WASD move   SPACE taser   X quit     @ you  T staff  M mannequin'
  term.frame(table.concat(rows, '\n'))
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

local function update(dt)
  state.message_for = state.message_for - dt
  state.zap_for = math.max(0, state.zap_for - dt)
  state.hurt = math.max(0, state.hurt - dt)
  if state.dead or state.won then return end
  state.move_wait = state.move_wait - dt
  if state.move_wait <= 0 then
    local dx, dy = 0, 0
    if down('w', 'up') then dy = -1
    elseif down('s', 'down') then dy = 1
    elseif down('a', 'left') then dx = -1
    elseif down('d', 'right') then dx = 1 end
    if dx ~= 0 or dy ~= 0 then
      try_move(dx, dy)
      state.move_wait = MOVE_EVERY
    end
  end
  local dist = nil
  for _, thing in ipairs(state.things) do
    if (thing.kind == 'T' or thing.kind == 'M') and not state.dead then
      thing.stun = math.max(0, thing.stun - dt)
      thing.wait = thing.wait - dt
      local frozen = thing.stun > 0 or (thing.kind == 'M' and watched(thing))
      if thing.wait <= 0 and not frozen then
        dist = dist or distances()
        step_enemy(thing, dist)
        thing.wait = (thing.kind == 'T' and STAFF_EVERY or MANNEQUIN_EVERY) * (state.hurt > 0 and 2.5 or 1)
      end
    end
  end
end

new_game()
render()
keys.capture(true)
term.every(50, function()
  local now = term.clock()
  local dt = math.min(0.2, math.max(0.001, now - last_clock))
  last_clock = now
  if pressed('x') then
    keys.capture(false)
    term.exit()
    return
  end
  local again = pressed('r')
  local shoot = pressed('space')
  if (state.dead or state.won) and again then new_game() end
  if shoot and not state.dead and not state.won then fire() end
  update(dt)
  render()
end)
