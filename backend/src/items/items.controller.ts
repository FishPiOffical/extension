import { 
  Controller, 
  Get, 
  Post, 
  Body, 
  Param, 
  UseGuards, 
  Request,
  Query,
  ForbiddenException,
  BadRequestException,
  ParseIntPipe,
  Res,
  Delete,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ItemsService } from './items.service';
import { UsersService } from '../users/users.service';
import { ItemStatus, ItemType } from './item.entity';
import { defaultAllowGlobals, loaderCode } from '../utils/injection';
import { createHash } from 'crypto';

@Controller('items')
export class ItemsController {
  constructor(
    private itemsService: ItemsService,
    private usersService: UsersService,
  ) {}

  @Get()
  async findAll(
    @Query('search') search?: string,
    @Query('type') type?: ItemType,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const pageNum = page ? parseInt(page, 10) : undefined;
    const limitNum = limit ? parseInt(limit, 10) : undefined;
    return this.itemsService.findAll(
      ItemStatus.APPROVED,
      search,
      type,
      pageNum,
      limitNum,
    );
  }

  @Get('pending')
  @UseGuards(JwtAuthGuard)
  async findPending(@Request() req) {
    if (!req.user.isAdmin) {
      throw new ForbiddenException('Admin access required');
    }
    const { items } = await this.itemsService.findAll(ItemStatus.PENDING);
    return items;
  }

  @Get('my-purchases')
  @UseGuards(JwtAuthGuard)
  async getMyPurchases(@Request() req, @Query('type') type?: ItemType) {
    return this.itemsService.getUserPurchases(req.user.userId, type);
  }

  @Get('my-published')
  @UseGuards(JwtAuthGuard)
  async getMyPublished(@Request() req, @Query('type') type?: ItemType) {
    return this.itemsService.findMyItems(req.user.userId, type);
  }

  @Get('my-drafts')
  @UseGuards(JwtAuthGuard)
  async getMyDrafts(@Request() req, @Query('type') type?: ItemType) {
    return this.itemsService.findMyDrafts(req.user.userId, type);
  }

  @Get('author/:username')
  async getByAuthor(@Param('username') username: string) {
    return this.itemsService.findByAuthor(username);
  }

  // 按项目标识符访问详情，需声明在 :id 系列路由之前
  @Get('ext/:identifier')
  @UseGuards(JwtAuthGuard)
  async getByIdentifier(@Param('identifier') identifier: string, @Request() req) {
    return this.itemsService.findOneByIdentifier(identifier, undefined, req.user?.userId);
  }

  @Get('ext/:identifier/:version')
  @UseGuards(JwtAuthGuard)
  async getByIdentifierVersion(
    @Param('identifier') identifier: string,
    @Param('version', ParseIntPipe) version: number,
    @Request() req,
  ) {
    return this.itemsService.findOneByIdentifier(identifier, version, req.user?.userId);
  }

  @Get(':id.js')
  async getItemCode(@Param('id') id: number, @Query('userId') userId: string, @Res() res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Content-Type', 'application/javascript');
    const item = await this.itemsService.findApprovedItemById(id);
    if (!item) {
      res.send(`console.warn('Item not found');`);
      return;
    }
    if (item.status !== ItemStatus.APPROVED) {
      if (!userId || item.author.id !== userId) {
        throw new ForbiddenException('Item not approved');
      }
    }
    if (item.type !== ItemType.EXTENSION) {
      res.send(`console.warn('Only extension type items can be loaded as scripts');`);
      return;
    }
    if (item.status === ItemStatus.APPROVED) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    const allowGlobals = defaultAllowGlobals;
    const code =`export const activate = async (window, document, fishpi) => {
  const { ${allowGlobals.join(', ')} } = window; // 允许访问这些全局变量
  let globalThis; // 禁止访问 globalThis
  ${item.code}
}
`;
    res.send(code);
  }

  @Get(':id.css')
  async getItemStyle(@Param('id', ParseIntPipe) id: number, @Query('userId') userId: string, @Res() res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Content-Type', 'text/css');
    const item = await this.itemsService.findApprovedItemById(id);
    if (!item) {
      res.send(`/* Item not found */`);
      return;
    }
    if (item.status !== ItemStatus.APPROVED) {
      if (!userId || item.author.id !== userId) {
        throw new ForbiddenException('Item not approved');
      }
    }
    if (item.type !== ItemType.THEME) {
      res.send(`/* Only theme type items can be loaded as styles */`);
      return;
    }
    if (item.status === ItemStatus.APPROVED) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    res.send(item.code);
  }

  @Get(':id/web-v3.js')
  async getWebHost(@Param('id') id: string, @Res() res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!/^[0-9]{1,19}$/.test(id)) throw new BadRequestException('用户标识无效');
    const template = loaderCode('web-v3');
    if (!template) throw new ServiceUnavailableException('扩展宿主暂不可用');
    const purchases = await this.itemsService.getUserPurchases(id);
    // This anonymous module only lists published versions. Author-only drafts stay inside the market.
    const enabled = purchases.filter(p => p.isEnabled && p.status === ItemStatus.APPROVED
      && (p.type === ItemType.EXTENSION || p.type === ItemType.THEME));
    const versions = new Map(enabled.map(p => [p.projectId, p.id]));
    const items = enabled.map(p => ({
      id: p.id, name: p.name, identifier: p.identifier, type: p.type,
      matchUrls: p.matchUrls ?? [],
      dependencies: (p.dependencies ?? []).map(dep => versions.get(dep.projectId)).filter(Boolean),
    }));
    res.type('application/javascript').send(
      'const __FISHPI_WEB_V3_ACCOUNT__ = ' + JSON.stringify({ userId: id, items }) + ';\n' + template,
    );
  }

  @Get(':id/loader.js')
  async getLoader(@Param('id') id: string, @Res() res, @Request() req) {
    const origin = req.query.origin || '';
    const cacheKey = `${id}:${origin}`;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'no-cache');

    const ifNoneMatch = req.headers['if-none-match'];

    const cached = this.itemsService.getUserLoaderCache(cacheKey);
    if (cached) {
      res.setHeader('ETag', cached.etag);
      if (ifNoneMatch && ifNoneMatch === cached.etag) {
        res.status(304).end();
        return;
      }
      res.send(cached.content);
      return;
    }

    const user = await this.usersService.findById(id);
    if (!user) {
      res.send(`
        const scriptSrc = new URL(import.meta.url);
        console.info(\`访问 \${scriptSrc.origin} 登录账号添加扩展吧！\`);
      `);
      return;
    }

    const items = await this.itemsService.getUserPurchases(user.id);
    const extensionIds = items.filter(p => p.type === 'extension' && p.isEnabled).map(i => i.id);
    const themeIds = items.filter(p => p.type === 'theme' && p.isEnabled).map(i => i.id);
    const extensionData = items.filter(p => p.isEnabled)
      .filter(p => !origin || p.matchUrls.some((pattern: string) => new RegExp(pattern.replace(/\*/g, '.*')).test(origin)))
      .map(i => ({ 
        id: i.id, 
        name: i.name, 
        matchUrls: i.matchUrls,
        identifier: i.identifier,
        dependencies: i.dependencies?.map(d => d.id) || []
      }));

    const content = loaderCode()
      .replace(/`{{#Ids}}`/, extensionIds.join(', '))
      .replace(/`{{#Themes}}`/, themeIds.join(', '))
      .replace(/['"`]{{#UserId}}['"`]/, `'${user.id}'`)
      .replace(/\[`{{#ExtensionData}}`\]/, JSON.stringify(extensionData));

    const etag = `W/"${createHash('md5').update(content).digest('hex')}"`;
    res.setHeader('ETag', etag);

    this.itemsService.setUserLoaderCache(cacheKey, content, etag, 60000);

    if (ifNoneMatch && ifNoneMatch === etag) {
      res.status(304).end();
      return;
    }

    res.send(content);
  }

  @Get(':id/app-extension')
  async getAppExtensions(@Param('id') id: string, @Request() req) {
    const user = await this.usersService.findById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const items = await this.itemsService.getUserPurchases(user.id);
    const host = req.headers.host;
    const protocol = req.protocol || 'http';
    const baseUrl = `${protocol}://${host}`;
    
    return items
      .filter(p => p.type === ItemType.APP_EXTENSION && p.isEnabled)
      .map(i => ({
        id: i.id,
        name: i.name,
        identifier: i.identifier,
        author: i.author?.username,
        version: i.version,
        url: `${baseUrl}/api/items/${i.id}/app-extension.js`
      }));
  }

  @Get(':id/app-theme')
  async getAppThemes(@Param('id') id: string, @Request() req) {
    const user = await this.usersService.findById(id);
    if (!user) {
      return [];
    }
    const items = await this.itemsService.getUserPurchases(user.id);
    const host = req.headers.host;
    const protocol = req.protocol || 'http';
    const baseUrl = `${protocol}://${host}`;
    
    return items
      .filter(p => p.type === ItemType.APP_THEME && p.isEnabled)
      .map(i => ({
        id: i.id,
        name: i.name,
        identifier: i.identifier,
        author: i.author?.username,
        version: i.version,
        url: `${baseUrl}/api/items/${i.id}/app-theme.json`
      }));
  }

  @Get(':id/app-extension.js')
  async getAppExtensionCode(@Param('id', ParseIntPipe) id: number, @Query('userId') userId: string, @Res() res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Content-Type', 'application/javascript');
    const item = await this.itemsService.findApprovedItemById(id);
    if (!item) {
      res.send(`console.warn('Item not found');`);
      return;
    }
    if (item.status !== ItemStatus.APPROVED) {
      if (!userId || item.author.id !== userId) {
        throw new ForbiddenException('Item not approved');
      }
    }
    if (item.type !== ItemType.APP_EXTENSION) {
      res.send(`console.warn('Only app-extension type items can be loaded as scripts');`);
      return;
    }
    if (item.status === ItemStatus.APPROVED) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    res.send(item.code);
  }

  @Get(':id/app-theme.json')
  async getAppThemeCode(@Param('id', ParseIntPipe) id: number, @Query('userId') userId: string, @Res() res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Content-Type', 'application/json');
    const item = await this.itemsService.findApprovedItemById(id);
    if (!item) {
      res.status(404).send({ message: 'Item not found' });
      return;
    }
    if (item.status !== ItemStatus.APPROVED) {
      if (!userId || item.author.id !== userId) {
        throw new ForbiddenException('Item not approved');
      }
    }
    if (item.type !== ItemType.APP_THEME) {
      res.status(400).send({ message: 'Only app-theme type items can be loaded as json' });
      return;
    }
    if (item.status === ItemStatus.APPROVED) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    res.send(item.code);
  }

  @Get(':id/storage/:key')
  async getStorageItem(@Param('id', ParseIntPipe) id: number, @Param('key') key: string, @Query('userId') userId: string, @Request() req) {
    const uid = userId || req.user?.userId;
    if (!uid) throw new ForbiddenException();
    const storage = await this.itemsService.getStorage(uid, id);
    return storage[key];
  }

  @Post(':id/storage')
  async setStorageItem(@Param('id', ParseIntPipe) id: number, @Body() body: { key: string; value: any }, @Query('userId') userId: string, @Request() req) {
    const uid = userId || req.user?.userId;
    if (!uid) throw new ForbiddenException();
    if (!body || typeof body.key !== 'string') {
        throw new BadRequestException('Invalid key');
    }
    return this.itemsService.setStorageItem(uid, id, body.key, body.value);
  }

  @Delete(':id/storage/:key')
  async removeStorageItem(@Param('id', ParseIntPipe) id: number, @Param('key') key: string, @Query('userId') userId: string, @Request() req) {
    const uid = userId || req.user?.userId;
    if (!uid) throw new ForbiddenException();
    return this.itemsService.removeStorageItem(uid, id, key);
  }

  @Delete(':id/storage')
  async clearStorage(@Param('id', ParseIntPipe) id: number, @Query('userId') userId: string, @Request() req) {
    const uid = userId || req.user?.userId;
    if (!uid) throw new ForbiddenException();
    return this.itemsService.clearStorage(uid, id);
  }

  @Get(':id/global-storage/:key')
  async getGlobalStorageItem(@Param('id', ParseIntPipe) id: number, @Param('key') key: string) {
    const storage = await this.itemsService.getGlobalStorage(id);
    return storage[key];
  }

  @Post(':id/global-storage')
  async setGlobalStorageItem(@Param('id', ParseIntPipe) id: number, @Body() body: { key: string; value: any }) {
    if (!body || typeof body.key !== 'string') {
        throw new BadRequestException('Invalid key');
    }
    return this.itemsService.setGlobalStorageItem(id, body.key, body.value);
  }

  @Delete(':id/global-storage/:key')
  async removeGlobalStorageItem(@Param('id', ParseIntPipe) id: number, @Param('key') key: string) {
    return this.itemsService.removeGlobalStorageItem(id, key);
  }

  @Delete(':id/global-storage')
  async clearGlobalStorage(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.clearGlobalStorage(id);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async findOne(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.findOne(id, req.user.userId, req.user.isAdmin);
  }

  @Get(':id/versions')
  @UseGuards(JwtAuthGuard)
  async getVersions(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.findVersions(id, req.user.userId);
  }

  @Get(':id/dependencies')
  @UseGuards(JwtAuthGuard)
  async getRecursiveDependencies(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.getRecursiveDependencies(id);
  }

  @Post('upload')
  @UseGuards(JwtAuthGuard)
  async createItem(
    @Body() body: { name: string; description: string; identifier?: string; price: string; type: ItemType; code: string; language: string; matchUrls?: string[]; upgradeFromId?: number; isDraft?: boolean; dependencyIds?: number[] },
    @Request() req,
  ) {
    return this.itemsService.create(
      {
        name: body.name,
        description: body.description,
        identifier: body.identifier,
        type: body.type,
        code: body.code,
        language: body.language,
        price: parseInt(body.price) || 0,
        matchUrls: body.matchUrls,
      },
      req.user.userId,
      body.upgradeFromId,
      body.isDraft || false,
      body.dependencyIds,
    );
  }

  @Post(':id/withdraw')
  @UseGuards(JwtAuthGuard)
  async withdraw(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.withdraw(id, req.user.userId);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  async delete(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.delete(id, req.user.userId);
  }

  @Post(':id/review')
  @UseGuards(JwtAuthGuard)
  async review(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { status: ItemStatus; comment?: string },
    @Request() req,
  ) {
    if (!req.user.isAdmin) {
      throw new ForbiddenException('Admin access required');
    }
    return this.itemsService.review(id, body.status, body.comment);
  }

  @Post(':id/identifier')
  @UseGuards(JwtAuthGuard)
  async updateIdentifier(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { identifier: string },
    @Request() req,
  ) {
    return this.itemsService.updateIdentifier(id, body.identifier, req.user.userId);
  }

  @Post(':id/purchase')
  @UseGuards(JwtAuthGuard)
  async purchase(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.purchase(id, req.user.userId);
  }

  @Delete(':id/purchase')
  @UseGuards(JwtAuthGuard)
  async removePurchase(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.removePurchase(id, req.user.userId);
  }

  @Post(':id/toggle')
  @UseGuards(JwtAuthGuard)
  async toggleState(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { isEnabled: boolean },
    @Request() req
  ) {
    return this.itemsService.toggleItemState(id, req.user.userId, body.isEnabled);
  }

  @Post(':id/auto-update')
  @UseGuards(JwtAuthGuard)
  async setAutoUpdate(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { isAutoUpdate: boolean },
    @Request() req
  ) {
    return this.itemsService.setAutoUpdate(id, req.user.userId, body.isAutoUpdate);
  }

  @Post('draft/:id/update')
  @UseGuards(JwtAuthGuard)
  async updateDraft(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { name?: string; description?: string; identifier?: string; price?: string; type?: ItemType; code?: string; language?: string; matchUrls?: string[]; dependencyIds?: number[] },
    @Request() req,
  ) {
    return this.itemsService.updateDraft(
      id,
      {
        name: body.name,
        description: body.description,
        identifier: body.identifier,
        type: body.type,
        code: body.code,
        language: body.language,
        price: body.price ? parseInt(body.price) : undefined,
        matchUrls: body.matchUrls,
      },
      req.user.userId,
      body.dependencyIds,
    );
  }

  @Post('draft/:id/publish')
  @UseGuards(JwtAuthGuard)
  async publishDraft(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.publishDraft(id, req.user.userId);
  }

  @Post(':id/comments')
  @UseGuards(JwtAuthGuard)
  async addComment(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { content: string; parentId?: number },
    @Request() req,
  ) {
    return this.itemsService.addComment(id, req.user.userId, body.content, body.parentId);
  }

  @Get(':id/comments')
  async getComments(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.getComments(id);
  }

  @Post('comments/:id/block')
  @UseGuards(JwtAuthGuard)
  async blockComment(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.blockComment(id, req.user.userId);
  }

  @Post('comments/:id/report')
  @UseGuards(JwtAuthGuard)
  async reportComment(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.reportComment(id);
  }

  @Get('comments/reported')
  @UseGuards(JwtAuthGuard)
  async getReportedComments(@Request() req) {
    return this.itemsService.getReportedComments(req.user.userId);
  }

  @Post('comments/:id/ignore')
  @UseGuards(JwtAuthGuard)
  async ignoreReport(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.itemsService.ignoreReport(id, req.user.userId);
  }

  @Post(':id/add-test')
  @UseGuards(JwtAuthGuard)
  async addTestItem(@Param('id', ParseIntPipe) id: number, @Request() req) {
    if (!req.user.isAdmin) {
      throw new ForbiddenException('Admin access required');
    }
    return this.itemsService.addTestItem(id, req.user.userId);
  }
}
