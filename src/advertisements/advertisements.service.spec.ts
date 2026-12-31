import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import {
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  ValidationPipe,
} from '@nestjs/common';
import { AdvertisementsService } from './advertisements.service';
import { Advertisement } from './entities/advertisement.entity';
import { GetAdvertisementsDto } from './dto/get-advertisements.dto';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { CategoriesService } from '../categories/categories.service';
import { BiddingService } from '../bidding/bidding.service';
import { BiddingCleanupService } from '../bidding/bidding-cleanup.service';
import { Category } from '../categories/entities/category.entity';
import { UserRole } from '../common/enums/user-role.enum';
import { ApprovalStatus } from '../common/enums/approval-status.enum';

describe('AdvertisementsService', () => {
  let service: AdvertisementsService;
  let adRepository: jest.Mocked<Repository<Advertisement>>;
  let categoriesService: jest.Mocked<CategoriesService>;
  let biddingService: {
    parseConfig: jest.Mock;
    createForAd: jest.Mock;
    assertPriceCompatible: jest.Mock;
  };
  let biddingCleanup: {
    collectPendingBidders: jest.Mock;
    notifyAdRemoved: jest.Mock;
  };

  let mockManager: any;

  const mockAdRepository = () => ({
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
    createQueryBuilder: jest.fn(),
  });

  const mockCategoriesService = () => ({
    findById: jest.fn(),
  });

  const mockDataSource = () => ({
    transaction: jest.fn((cb) => cb(mockManager)),
  });

  beforeEach(async () => {
    mockManager = {
      findOne: jest.fn(),
      create: jest.fn().mockImplementation((_, val) => val),
      save: jest.fn(),
      remove: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdvertisementsService,
        {
          provide: getRepositoryToken(Advertisement),
          useFactory: mockAdRepository,
        },
        {
          provide: CategoriesService,
          useFactory: mockCategoriesService,
        },
        {
          provide: BiddingService,
          useValue: {
            parseConfig: jest.fn(),
            createForAd: jest.fn(),
            assertPriceCompatible: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: BiddingCleanupService,
          useValue: {
            collectPendingBidders: jest.fn().mockResolvedValue([]),
            notifyAdRemoved: jest.fn(),
          },
        },
        {
          provide: DataSource,
          useFactory: mockDataSource,
        },
      ],
    }).compile();

    service = module.get<AdvertisementsService>(AdvertisementsService);
    adRepository = module.get(getRepositoryToken(Advertisement));
    categoriesService = module.get(CategoriesService);
    biddingService = module.get(BiddingService);
    biddingCleanup = module.get(BiddingCleanupService);
  });

  describe('create', () => {
    it('should create an advertisement if the category exists and is active', async () => {
      const dto = {
        title: 'iPhone 15',
        description: 'New iPhone',
        price: 999,
        categoryId: 1,
      };
      const mockCategory = {
        id: 1,
        name: 'Phones',
        isActive: true,
      } as Category;
      const mockAd = {
        id: 1,
        ...dto,
        userId: 1,
        slug: 'iphone-15-123456',
      } as Advertisement;

      categoriesService.findById.mockResolvedValue(mockCategory);
      adRepository.create.mockReturnValue(mockAd);
      adRepository.save.mockResolvedValue(mockAd);

      const result = await service.create(dto, 1);
      expect(result).toEqual(mockAd);
      expect(categoriesService.findById).toHaveBeenCalledWith(1);
    });

    it('should throw BadRequestException if the category is inactive', async () => {
      const dto = {
        title: 'iPhone 15',
        description: 'New iPhone',
        price: 999,
        categoryId: 1,
      };
      const mockCategory = {
        id: 1,
        name: 'Phones',
        isActive: false,
      } as Category;

      categoriesService.findById.mockResolvedValue(mockCategory);

      await expect(service.create(dto, 1)).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException if the category does not exist', async () => {
      const dto = {
        title: 'iPhone 15',
        description: 'New iPhone',
        price: 999,
        categoryId: 999,
      };

      categoriesService.findById.mockRejectedValue(new NotFoundException());

      await expect(service.create(dto, 1)).rejects.toThrow(NotFoundException);
    });
  });

  describe('create with bidding', () => {
    const baseDto = {
      title: 'Vintage Camera',
      description: 'Works',
      price: 500,
      categoryId: 1,
    };
    const parsed = { minPrice: '300.00', minIncrement: '10.00', expiresAt: null };

    beforeEach(() => {
      categoriesService.findById.mockResolvedValue({
        id: 1,
        isActive: true,
      } as Category);
      adRepository.create.mockImplementation((v: any) => v);
    });

    it('creates the ad and its bidding row in one transaction', async () => {
      biddingService.parseConfig.mockReturnValue(parsed);
      mockManager.save.mockResolvedValue({ id: 9, ...baseDto });

      const result = await service.create(
        {
          ...baseDto,
          biddingEnabled: true,
          bidMinPrice: '300',
          bidMinIncrement: '10',
        } as any,
        1,
      );

      expect(biddingService.parseConfig).toHaveBeenCalledWith(
        { minPrice: '300', minIncrement: '10', expiresAt: undefined },
        500,
      );
      expect(biddingService.createForAd).toHaveBeenCalledWith(
        mockManager,
        9,
        parsed,
      );
      expect(adRepository.save).not.toHaveBeenCalled();
      expect(result.id).toBe(9);
    });

    it('does not leak bidding fields into the Advertisement entity', async () => {
      biddingService.parseConfig.mockReturnValue(parsed);
      mockManager.save.mockResolvedValue({ id: 9 });

      await service.create(
        {
          ...baseDto,
          biddingEnabled: true,
          bidMinPrice: '300',
          bidMinIncrement: '10',
        } as any,
        1,
      );

      const created = adRepository.create.mock.calls[0][0] as any;
      expect(created).not.toHaveProperty('biddingEnabled');
      expect(created).not.toHaveProperty('bidMinPrice');
      expect(created).not.toHaveProperty('bidMinIncrement');
      expect(created).not.toHaveProperty('bidExpiresAt');
    });

    it('rejects invalid bidding config before saving anything', async () => {
      biddingService.parseConfig.mockImplementation(() => {
        throw new BadRequestException('minPrice cannot be higher');
      });

      await expect(
        service.create(
          { ...baseDto, biddingEnabled: true, bidMinPrice: '900' } as any,
          1,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(adRepository.save).not.toHaveBeenCalled();
      expect(mockManager.save).not.toHaveBeenCalled();
    });

    it('skips bidding when biddingEnabled is false', async () => {
      adRepository.save.mockResolvedValue({ id: 3 } as Advertisement);

      await service.create(
        { ...baseDto, biddingEnabled: false, bidMinPrice: '1' } as any,
        1,
      );

      expect(biddingService.parseConfig).not.toHaveBeenCalled();
      expect(biddingService.createForAd).not.toHaveBeenCalled();
      expect(adRepository.save).toHaveBeenCalled();
    });

    it('update() refuses a price below the bidding minimum', async () => {
      adRepository.findOne.mockResolvedValue({
        id: 1,
        userId: 1,
        categoryId: 1,
      } as Advertisement);
      biddingService.assertPriceCompatible.mockRejectedValueOnce(
        new BadRequestException('Price cannot be lower'),
      );

      await expect(service.update(1, { price: 10 }, 1)).rejects.toThrow(
        BadRequestException,
      );
      expect(adRepository.save).not.toHaveBeenCalled();
    });

    it('allows creating a bid-enabled ad with neither price nor bidMinPrice', async () => {
      biddingService.parseConfig.mockReturnValue({
        minPrice: null,
        expiresAt: null,
      });
      mockManager.save.mockResolvedValue({ id: 10 });

      await service.create(
        {
          title: 'Open Auction Item',
          description: 'Make an offer',
          categoryId: 1,
          biddingEnabled: true,
        } as any,
        1,
      );

      expect(biddingService.parseConfig).toHaveBeenCalledWith(
        { minPrice: null, minIncrement: null, expiresAt: undefined },
        null,
      );
      expect(adRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ price: null }),
      );
    });

    it('rejects missing price when bidding is not enabled', async () => {
      await expect(
        service.create(
          {
            title: 'No Price Item',
            description: 'Missing price',
            categoryId: 1,
            biddingEnabled: false,
          } as any,
          1,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('update', () => {
    it('should update an advertisement if the user owns it', async () => {
      const mockAd = {
        id: 1,
        title: 'Old Title',
        userId: 1,
        categoryId: 1,
        slug: 'old-title-123',
      } as Advertisement;
      const dto = { title: 'New Title' };

      adRepository.findOne.mockResolvedValue(mockAd);
      adRepository.save.mockImplementation(async (ad) => ad as Advertisement);

      const result = await service.update(1, dto, 1);
      expect(result.title).toBe('New Title');
      expect(result.slug).toBe('old-title-123'); // slug is immutable
    });

    it('should throw ForbiddenException if user does not own the advertisement', async () => {
      const mockAd = {
        id: 1,
        title: 'Old Title',
        userId: 2,
        categoryId: 1,
      } as Advertisement;
      const dto = { title: 'New Title' };

      adRepository.findOne.mockResolvedValue(mockAd);

      await expect(service.update(1, dto, 1)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('findAll & findOpenBidding filtering', () => {
    let qb: any;

    beforeEach(() => {
      qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      adRepository.createQueryBuilder.mockReturnValue(qb);
    });

    it('findAll without biddingEnabled does not filter on bidding.adId', async () => {
      await service.findAll({ page: 1, limit: 10 });
      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('findAll with biddingEnabled: true filters for bidding.adId IS NOT NULL', async () => {
      await service.findAll({ page: 1, limit: 10, biddingEnabled: true });
      expect(qb.andWhere).toHaveBeenCalledWith('bidding.adId IS NOT NULL');
    });

    it('findAll with biddingEnabled: false filters for bidding.adId IS NULL', async () => {
      await service.findAll({ page: 1, limit: 10, biddingEnabled: false });
      expect(qb.andWhere).toHaveBeenCalledWith('bidding.adId IS NULL');
    });

    it('findOpenBidding filters for OPEN status and non-expired deadline', async () => {
      const now = new Date('2026-12-30T12:00:00.000Z');
      await service.findOpenBidding({ page: 1, limit: 6 }, now);

      expect(qb.andWhere).toHaveBeenCalledWith('bidding.adId IS NOT NULL');
      expect(qb.andWhere).toHaveBeenCalledWith('bidding.status = :openStatus', {
        openStatus: BiddingStatus.OPEN,
      });
      // Third andWhere is the Brackets(expiresAt IS NULL OR expiresAt > :now)
      expect(qb.andWhere).toHaveBeenCalledTimes(3);
    });

    it('GetAdvertisementsDto transforms "true"/"false" strings and rejects invalid values', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      await expect(
        pipe.transform(
          { biddingEnabled: 'false' },
          { type: 'query', metatype: GetAdvertisementsDto },
        ),
      ).resolves.toMatchObject({ biddingEnabled: false });

      await expect(
        pipe.transform(
          { biddingEnabled: 'true' },
          { type: 'query', metatype: GetAdvertisementsDto },
        ),
      ).resolves.toMatchObject({ biddingEnabled: true });

      await expect(
        pipe.transform(
          { biddingEnabled: 'invalid' },
          { type: 'query', metatype: GetAdvertisementsDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('findBySlug', () => {
    it('should return the advertisement matching the slug', async () => {
      const mockAd = { id: 1, slug: 'iphone-15-123' } as Advertisement;
      adRepository.findOne.mockResolvedValue(mockAd);

      await expect(service.findBySlug('iphone-15-123')).resolves.toBe(mockAd);
      expect(adRepository.findOne).toHaveBeenCalledWith({
        where: { slug: 'iphone-15-123' },
        relations: { user: true, category: true, bidding: true },
        withDeleted: true,
      });
    });

    it('should throw NotFoundException if the slug does not exist', async () => {
      adRepository.findOne.mockResolvedValue(null);

      await expect(service.findBySlug('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('remove', () => {
    it('should remove an advertisement if user owns it', async () => {
      const mockAd = { id: 1, userId: 1 } as Advertisement;
      mockManager.findOne.mockResolvedValue(mockAd);
      mockManager.remove.mockResolvedValue(mockAd);

      await expect(
        service.remove(1, { sub: 1, type: 'access' }),
      ).resolves.not.toThrow();
      expect(mockManager.remove).toHaveBeenCalledWith(mockAd);
    });

    it('should throw ForbiddenException if user does not own the advertisement', async () => {
      const mockAd = { id: 1, userId: 2 } as Advertisement;
      mockManager.findOne.mockResolvedValue(mockAd);

      await expect(
        service.remove(1, { sub: 1, type: 'access' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should remove an advertisement if user is an approved admin', async () => {
      const mockAd = { id: 1, userId: 2 } as Advertisement;
      mockManager.findOne.mockResolvedValue(mockAd);
      mockManager.remove.mockResolvedValue(mockAd);

      await expect(
        service.remove(1, {
          sub: 1,
          type: 'access',
          role: UserRole.ADMIN,
          approvalStatus: ApprovalStatus.APPROVED,
        }),
      ).resolves.not.toThrow();
      expect(mockManager.remove).toHaveBeenCalledWith(mockAd);
    });
  });

  describe('remove with bidders', () => {
    const user = { sub: 1, type: 'access' } as any;

    it('notifies pending bidders only after the delete commits', async () => {
      const mockAd = { id: 1, userId: 1, title: 'Camera' } as Advertisement;
      mockManager.findOne.mockResolvedValue(mockAd);
      mockManager.save.mockResolvedValue({});
      mockManager.remove.mockResolvedValue(mockAd);
      biddingCleanup.collectPendingBidders.mockResolvedValue([8, 9]);

      await service.remove(1, user);

      expect(biddingCleanup.collectPendingBidders).toHaveBeenCalledWith(
        mockManager,
        1,
      );
      expect(biddingCleanup.notifyAdRemoved).toHaveBeenCalledWith(
        [8, 9],
        'Camera',
      );
      expect(
        biddingCleanup.collectPendingBidders.mock.invocationCallOrder[0],
      ).toBeLessThan(mockManager.remove.mock.invocationCallOrder[0]);
    });

    it('does not notify when the delete is refused', async () => {
      mockManager.findOne.mockResolvedValue({
        id: 1,
        userId: 2,
      } as Advertisement);

      await expect(service.remove(1, user)).rejects.toThrow(
        ForbiddenException,
      );
      expect(biddingCleanup.notifyAdRemoved).not.toHaveBeenCalled();
    });
  });

  describe('handleDbError translation', () => {
    it('should translate foreign key violation to NotFoundException', async () => {
      const dto = {
        title: 'iPhone 15',
        description: 'New iPhone',
        price: 999,
        categoryId: 1,
      };
      const mockCategory = {
        id: 1,
        name: 'Phones',
        isActive: true,
      } as Category;
      categoriesService.findById.mockResolvedValue(mockCategory);
      adRepository.create.mockReturnValue({} as any);

      const dbError = new Error('foreign key constraint fails');
      (dbError as any).code = 'ER_NO_REFERENCED_ROW_2';
      adRepository.save.mockRejectedValue(dbError);

      await expect(service.create(dto, 1)).rejects.toThrow(NotFoundException);
    });
  });
});
