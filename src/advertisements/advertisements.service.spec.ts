import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import {
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { AdvertisementsService } from './advertisements.service';
import { Advertisement } from './entities/advertisement.entity';
import { CategoriesService } from '../categories/categories.service';
import { Category } from '../categories/entities/category.entity';
import { UserRole } from '../common/enums/user-role.enum';
import { ApprovalStatus } from '../common/enums/approval-status.enum';

describe('AdvertisementsService', () => {
  let service: AdvertisementsService;
  let adRepository: jest.Mocked<Repository<Advertisement>>;
  let categoriesService: jest.Mocked<CategoriesService>;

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
          provide: DataSource,
          useFactory: mockDataSource,
        },
      ],
    }).compile();

    service = module.get<AdvertisementsService>(AdvertisementsService);
    adRepository = module.get(getRepositoryToken(Advertisement));
    categoriesService = module.get(CategoriesService);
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

  describe('findBySlug', () => {
    it('should return the advertisement matching the slug', async () => {
      const mockAd = { id: 1, slug: 'iphone-15-123' } as Advertisement;
      adRepository.findOne.mockResolvedValue(mockAd);

      await expect(service.findBySlug('iphone-15-123')).resolves.toBe(mockAd);
      expect(adRepository.findOne).toHaveBeenCalledWith({
        where: { slug: 'iphone-15-123' },
        relations: { user: true, category: true },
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
