const { Client } = require('pg');
const { ethers } = require('ethers');


const provider = new ethers.providers.JsonRpcProvider('https://mainnet.base.org');


// Интерфейсы для декодирования событий (как и раньше)
const erc20Interface = new ethers.utils.Interface([
  'event Transfer(address indexed from,address indexed to,uint256 value)'
]);
const v2Interface = new ethers.utils.Interface([
  'event PairCreated(address indexed token0, address indexed token1, address pair, uint256)',
  'event Sync(uint112 reserve0, uint112 reserve1)',
  'event Swap(address indexed sender,uint256 amount0In,uint256 amount1In,uint256 amount0Out,uint256 amount1Out,address indexed to)',
  'event Mint(address indexed sender,uint256 amount0,uint256 amount1)',
  'event Burn(address indexed sender,uint256 amount0,uint256 amount1,address indexed to)'
]);
const v3Interface = new ethers.utils.Interface([
  'event PoolCreated(address indexed token0,address indexed token1,uint24 indexed fee,int24 tickSpacing,address pool)',
  'event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)',
  'event Mint(address indexed sender,address indexed owner,int24 tickLower,int24 tickUpper,uint128 amount,uint256 amount0,uint256 amount1)',
  'event Burn(address indexed owner,int24 tickLower,int24 tickUpper,uint128 amount,uint256 amount0,uint256 amount1)'
]);


// Сигнатуры (topic0)
const topics = {
  transfer: ethers.utils.id('Transfer(address,address,uint256)'),
  pairCreateV2: ethers.utils.id('PairCreated(address,address,address,uint256)'),
  swapV2:    ethers.utils.id('Swap(address,uint256,uint256,uint256,uint256,address)'),
  pairV2Sync: ethers.utils.id('Sync(uint112,uint112)'),
  swapV3:    ethers.utils.id('Swap(address,address,int256,int256,uint160,uint128,int24)'),
  pairCreateV3: ethers.utils.id('PoolCreated(address,address,uint24,int24,address)'),
  mintV2:    ethers.utils.id('Mint(address,uint256,uint256)'),
  burnV2:    ethers.utils.id('Burn(address,uint256,uint256,address)'),
  mintV3:    ethers.utils.id('Mint(address,address,int24,int24,uint128,uint256,uint256)'),
  burnV3:    ethers.utils.id('Burn(address,int24,int24,uint128,uint256,uint256)')
};


// Функции-декодеры (как и в предыдущем примере) — без вызова getBlock
const handlers = {
  [topics.transfer]: async (log, blockTime) => {
    const decoded = erc20Interface.decodeEventLog('Transfer', log.data, log.topics);
    const fields =  {
      tokenAddress: log.address,
      txHash:       log.transactionHash,
      logIndex:     log.logIndex,
      blockTime:    blockTime,
      blockNumber:  log.blockNumber,
      from:         decoded.from,
      to:           decoded.to,
      valueRaw:     decoded.value.toString(),
      valueDecimal: decoded.value.toString()
    };

    await callInsertFullEvent(fields);

    return;
  },
  [topics.pairCreateV2]: async (log, blockTime) => {
    const decoded = v2Interface.decodeEventLog('PairCreated', log.data, log.topics);
    const fields =   {
      factory: log.address,
      txHash:       log.transactionHash,
      logIndex:     log.logIndex,
      blockTime:    blockTime,
      blockNumber:  log.blockNumber,
      pair: decoded.pair,
      toke0: decoded.token0,
      toke1: decoded.token1
    };

    await callPair2Created(fields);

    return;
  },
  [topics.pairV2Sync]: async (log, blockTime) => {
    const decoded = v2Interface.decodeEventLog('Sync', log.data, log.topics);
    const fields =   {
      txHash:       log.transactionHash,
      logIndex:     log.logIndex,
      blockTime:    blockTime,
      blockNumber:  log.blockNumber,
      pair: log.address,
      reserve0: decoded.reserve0.toString(),
      reserve1: decoded.reserve1.toString()
    };

    await callPair2Sync(fields);

    return;
  },
  [topics.swapV2]: async (log, blockTime) => {
    const decoded = v2Interface.decodeEventLog('Swap', log.data, log.topics);
    const tradeSide = decoded.amount0In.gt(0) || decoded.amount1In.gt(0) ? 'sell' : 'buy';
    const amountIn  = decoded.amount0In.gt(0) ? decoded.amount0In : decoded.amount1In;
    const amountOut = decoded.amount0Out.gt(0) ? decoded.amount0Out : decoded.amount1Out;
    const fields =   {
      txHash:      log.transactionHash,
      logIndex:    log.logIndex,
      blockTime:   blockTime,
      blockNumber: log.blockNumber,
      pairAddress: log.address,
      trader:      decoded.sender,
      tradeSide:   tradeSide,
      tokenIn:     null,
      tokenOut:    null,
      amountInRaw: amountIn.toString(),
      amountOutRaw: amountOut.toString(),
      tradeAmountUsd: null,
      tradeSuccess: true,
      dexName:     'uniswap_v2'
    };
    await callInsertFullEvent(fields);

    return;
  },
  [topics.pairCreateV3]: async (log, blockTime) => {
    const decoded = v3Interface.decodeEventLog('PoolCreated', log.data, log.topics);
    const fields =   {
      factory: log.address,
      txHash:       log.transactionHash,
      logIndex:     log.logIndex,
      blockTime:    blockTime,
      blockNumber:  log.blockNumber,
      pair: decoded.pool,
      toke0: decoded.token0,
      toke1: decoded.token1,
      fee: decoded.fee,
      tick_spacing: decoded.tickSpacing
    };

    await callPool3Created(fields);

    return;
  },
  [topics.swapV3]: async (log, blockTime) => {
    const decoded = v3Interface.decodeEventLog('Swap', log.data, log.topics);
    const tradeSide = decoded.amount0.lt(0) ? 'sell' : 'buy';
    const amountIn  = decoded.amount0.lt(0) ? decoded.amount1.mul(-1) : decoded.amount0;
    const amountOut = decoded.amount0.lt(0) ? decoded.amount0.mul(-1) : decoded.amount1.mul(-1);
    
    const sync = {
      pair: log.address,
      txHash:      log.transactionHash,
      logIndex:    log.logIndex,
      blockTime:   blockTime,
      blockNumber: log.blockNumber,
      sqrtpricex96: decoded.sqrtPriceX96.toString(),
      liquidity: decoded.liquidity.toString(),
      tick: decoded.tick.toString()
    };
    callPair3Sync(sync);

    const fields =   {
      txHash:      log.transactionHash,
      logIndex:    log.logIndex,
      blockTime:   blockTime,
      blockNumber: log.blockNumber,
      pairAddress: log.address,
      trader:      decoded.sender,
      tradeSide:   tradeSide,
      tokenIn:     null,
      tokenOut:    null,
      amountInRaw: amountIn.toString(),
      amountOutRaw: amountOut.toString(),
      tradeAmountUsd: null,
      tradeSuccess: true,
      dexName:     'uniswap_v3'
    };
    await callInsertFullEvent(fields);

    return;
  },
  [topics.mintV2]: async (log, blockTime) => {
    const decoded = v2Interface.decodeEventLog('Mint', log.data, log.topics);
    const fields =   {
      txHash:      log.transactionHash,
      logIndex:    log.logIndex,
      blockTime:   blockTime,
      blockNumber: log.blockNumber,
      lpPairAddress: log.address,
      lpProvider: decoded.sender,
      lpAction:   'add',
      lpAmount0Raw: decoded.amount0.toString(),
      lpAmount1Raw: decoded.amount1.toString(),
      lpAmountUsd: null
    };

    await callInsertFullEvent(fields);

    return;
  },
  [topics.burnV2]: async (log, blockTime) => {
    const decoded = v2Interface.decodeEventLog('Burn', log.data, log.topics);
    const fields =   {
      txHash:      log.transactionHash,
      logIndex:    log.logIndex,
      blockTime:   blockTime,
      blockNumber: log.blockNumber,
      lpPairAddress: log.address,
      lpProvider: decoded.sender,
      lpAction:   'remove',
      lpAmount0Raw: decoded.amount0.toString(),
      lpAmount1Raw: decoded.amount1.toString(),
      lpAmountUsd: null
    };
    await callInsertFullEvent(fields);

    return;
  },
  [topics.mintV3]: async (log, blockTime) => {
    console.log(log.transactionHash);
    console.log(log.data);
    const decoded = v3Interface.decodeEventLog('Mint', log.data, log.topics);
    const fields =   {
      txHash:      log.transactionHash,
      logIndex:    log.logIndex,
      blockTime:   blockTime,
      blockNumber: log.blockNumber,
      lpPairAddress: log.address,
      lpProvider: decoded.owner,
      lpAction:   'add',
      lpAmount0Raw: decoded.amount0.toString(),
      lpAmount1Raw: decoded.amount1.toString(),
      lpAmountUsd: null
    };
    await callInsertFullEvent(fields);

    return;
  },
  [topics.burnV3]: async (log, blockTime) => {
    const decoded = v3Interface.decodeEventLog('Burn', log.data, log.topics);
    const fields =   {
      txHash:      log.transactionHash,
      logIndex:    log.logIndex,
      blockTime:   blockTime,
      blockNumber: log.blockNumber,
      lpPairAddress: log.address,
      lpProvider: decoded.owner,
      lpAction:   'remove',
      lpAmount0Raw: decoded.amount0.toString(),
      lpAmount1Raw: decoded.amount1.toString(),
      lpAmountUsd: null
    };
    await callInsertFullEvent(fields);

    return;
  }
};


const db = new Client({
  host:     '127.0.0.1',
  port:     5432,
  user:     'postgres',
  password: 'diibxl6',
  database: 'base'
});

async function callPair2Created(fields) {
  const params = new Array(7).fill(null);

  params[0] = fields.factory;
  params[1] = fields.pair;
  params[2] = fields.toke0;
  params[3] = fields.toke1;
  params[4] = 2;
  params[5] = 0.0;
  params[6] = fields.blockNumber;
  
  const placeholders = params.map((_, idx) => `$${idx + 1}`).join(',');
  await db.query(`SELECT dex.pair_v2_create(${placeholders})`, params);
}

async function callPool3Created(fields) {
  const params = new Array(8).fill(null);

  params[0] = fields.factory;
  params[1] = fields.pair;
  params[2] = fields.toke0;
  params[3] = fields.toke1;
  params[4] = 3;
  params[5] = fields.fee;
  params[6] = fields.tick_spacing;
  params[7] = fields.blockNumber;

  //console.log(params);
  
  const placeholders = params.map((_, idx) => `$${idx + 1}`).join(',');
  await db.query(`SELECT dex.pair_v3_create(${placeholders})`, params);
}

async function callPair2Sync(fields) {
  const params = new Array(4).fill(null);

  params[0] = fields.pair;
  params[1] = fields.reserve0;
  params[2] = fields.reserve1;
  params[3] = fields.blockNumber;
  
  const placeholders = params.map((_, idx) => `$${idx + 1}`).join(',');
  await db.query(`SELECT dex.pair_v2_sync(${placeholders})`, params);
}

async function callPair3Sync(fields) {
  const params = new Array(7).fill(null);

  params[0] = fields.pair;
  params[1] = fields.liquidity;
  params[2] = fields.sqrtpricex96;
  params[3] = fields.tick;
  params[4] = 0;
  params[5] = 0;
  params[6] = fields.blockNumber;

  //console.log(fields);
  
  const placeholders = params.map((_, idx) => `$${idx + 1}`).join(',');
  await db.query(`SELECT dex.pair_v3_sync(${placeholders})`, params);
}

async function callInsertFullEvent(fields) {
  console.log(fields.lpPairAddress +  ' - ' + fields.lpAction);

  const params = new Array(34).fill(null);
  if (fields.tokenAddress) {
    params[0] = fields.tokenAddress;
    params[1] = fields.txHash;
    params[2] = fields.logIndex;
    params[3] = fields.blockTime;
    params[4] = fields.blockNumber;
    params[5] = fields.from;
    params[6] = fields.to;
    params[7] = fields.valueRaw;
    params[8] = fields.valueDecimal;
  }
  if (fields.pairAddress && fields.tradeSide) {
    params[1] = fields.txHash;
    params[2] = fields.logIndex;
    params[3] = fields.blockTime;
    params[4] = fields.blockNumber;
    params[9]  = fields.pairAddress;
    params[10] = fields.trader;
    params[11] = fields.tradeSide;
    params[12] = fields.tokenIn;
    params[13] = fields.tokenOut;
    params[14] = fields.amountInRaw;
    params[15] = fields.amountOutRaw;
    params[16] = fields.tradeAmountUsd;
    params[17] = fields.tradeSuccess ?? true;
    params[18] = fields.dexName;
  }

  
  if (fields.lpPairAddress && fields.lpAction) {
    

    params[1] = fields.txHash;
    params[2] = fields.logIndex;
    params[3] = fields.blockTime;
    params[4] = fields.blockNumber;
    params[19] = fields.lpPairAddress;
    params[20] = fields.lpProvider;
    params[21] = fields.lpAction;
    params[22] = fields.lpAmount0Raw;
    params[23] = fields.lpAmount1Raw;
    params[24] = fields.lpAmountUsd;
  }
  const placeholders = params.map((_, idx) => `$${idx + 1}`).join(',');
  await db.query(`SELECT dex.insert_full_event(${placeholders})`, params);
}


async function lastBlock() {

}

async function lastBlock(block) {

}


/**
 * Получает все логи нужных типов, используя один вызов getLogs.
 * Сначала предварительно загружает timestamp каждого блока в диапазоне.
 */
async function processAllEventsWithPrefetchedBlocks(fromBlock, toBlock) {
  await db.connect();
  await db.query('BEGIN');

  // 1. Предварительно загружаем блоки и сохраняем timestamp в Map
  const blockTimestamps = new Map();
  const blockPromises = [];
  for (let b = fromBlock; b <= toBlock; b++) {
    blockPromises.push(
      provider.getBlock(b).then(block => {
        blockTimestamps.set(b, new Date(block.timestamp * 1000));
      })
    );
  }
  await Promise.all(blockPromises);


  // 2. Единый запрос к getLogs для всех типов событий
  const allTopics = [
    //topics.transfer,
    //topics.pairCreateV2,
    //topics.pairV2Sync,
   // topics.mintV2,
  //  topics.burnV2,
    //topics.swapV2,
    //topics.pairCreateV3,
    //topics.swapV3,
    topics.mintV3,
    //topics.burnV3
  ];
  const logs = await provider.getLogs({
    topics: [allTopics],
    fromBlock,
    toBlock
  });

  // 3. Обрабатываем каждый лог, не делая дополнительных запросов
  for (const log of logs) {
    const handler = handlers[log.topics[0]];
    if (!handler) continue;
    try {
      const blockTime = blockTimestamps.get(log.blockNumber);
      await handler(log, blockTime);
      //await callInsertFullEvent(fields);
    } catch (err) {
      console.error('Error handling log\n', err);
    }
  }
  await db.query('COMMIT');

  console.log(`Processed ${logs.length} logs from block ${fromBlock} to ${toBlock}`);
  await db.end();
}

processAllEventsWithPrefetchedBlocks(34283597, 34283697)
  .catch(err => {
    console.error(err);
    db.end();
  });