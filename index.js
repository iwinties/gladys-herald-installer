import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { createApp } from './src/app.js';

const gladys = new GladysIntegration();

try {
  await createApp(gladys).start();
  await gladys.connect();
} catch (error) {
  logger.error('The integration could not start', error);
  process.exit(1);
}
